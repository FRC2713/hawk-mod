/**
 * Enough of Google Sheets to run the mentor form script in a test. It is
 * deliberately as unhelpful as the real thing: an ordinary cell turns
 * `2011-12` into a date and `0123` into a number, `=` is always a formula, and
 * a plain-text cell shows an apostrophe instead of hiding it. Where Google's
 * own behaviour is unclear, this takes the worse case. It is a model, so a
 * real sheet still has to be tried: that is what Check setup is for.
 */

type Value = string | number | boolean | Date;
type Rule = { list?: () => Value[]; date?: boolean };
type Cell = { value: Value; formula: string; format: string; rule?: Rule };

function zoneParts(date: Date, zone: string): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(date)
      .map((x) => [x.type, x.value])
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

export function parseIn(text: string, zone: string): Date {
  const full = text.length === 10 ? `${text} 00:00:00` : text;
  const wanted = Date.parse(full.replace(" ", "T") + "Z");
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const shown = zoneParts(new Date(guess), zone).replace(" ", "T") + "Z";
    guess += wanted - Date.parse(shown);
  }
  return new Date(guess);
}

class Range {
  constructor(
    readonly tab: FakeTab,
    readonly r: number,
    readonly c: number,
    readonly h: number,
    readonly w: number
  ) {
    if (r < 1 || c < 1 || h < 1 || w < 1) throw new Error("bad range");
    if (r + h - 1 > tab.maxRows || c + w - 1 > tab.maxColumns) {
      throw new Error("outside the sheet");
    }
  }
  private each(f: (cell: Cell, i: number, j: number) => void) {
    for (let i = 0; i < this.h; i++) {
      for (let j = 0; j < this.w; j++) {
        f(this.tab.cell(this.r + i, this.c + j), i, j);
      }
    }
    return this;
  }
  private grid<T>(f: (cell: Cell) => T): T[][] {
    const out: T[][] = Array.from({ length: this.h }, () => []);
    this.each((cell, i) => out[i]!.push(f(cell)));
    return out;
  }
  getValues = () => this.grid((c) => c.value);
  getValue = () => this.getValues()[0]![0]!;
  getFormulas = () => this.grid((c) => c.formula);
  getFormula = () => this.getFormulas()[0]![0]!;
  getNumberFormat = () => this.grid((c) => c.format)[0]![0]!;
  setNumberFormat = (format: string) => this.each((c) => (c.format = format));
  setValue = (v: Value) => this.each((c) => this.tab.enter(c, v));
  setValues(rows: Value[][]) {
    if (rows.length !== this.h || rows.some((r) => r.length !== this.w)) {
      throw new Error("wrong size");
    }
    return this.each((c, i, j) => this.tab.enter(c, rows[i]![j]!));
  }
  setRichTextValue = (t: { text: string }) =>
    this.each((c) => this.tab.store(c, t.text, ""));
  clearContent = () => this.each((c) => this.tab.store(c, "", ""));
  clearDataValidations = () => this.each((c) => delete c.rule);
  setDataValidation = (rule: Rule) => this.each((c) => (c.rule = rule));
  insertCheckboxes = () => this.each((c) => this.tab.store(c, false, ""));
  setBackground = () => this;
  setFontWeight = () => this;
  setVerticalAlignment = () => this;
  setWrap = () => this;
}

export class FakeTab {
  cells = new Map<string, Cell>();
  maxRows = 120;
  maxColumns = 26;
  constructor(
    readonly book: FakeBook,
    readonly name: string
  ) {}
  cell(r: number, c: number): Cell {
    const key = `${r},${c}`;
    let cell = this.cells.get(key);
    if (!cell) {
      cell = { value: "", formula: "", format: "General" };
      this.cells.set(key, cell);
    }
    return cell;
  }
  store(cell: Cell, value: Value, formula: string) {
    if (value !== "" && cell.rule?.list) {
      if (!cell.rule.list().includes(value)) throw new Error("not in the list");
    }
    if (value !== "" && cell.rule?.date && !(value instanceof Date)) {
      throw new Error("not a date");
    }
    this.book.app.writes.push({ book: this.book.name, tab: this.name });
    if (formula) this.book.app.formulasRun.push(formula);
    cell.value = value;
    cell.formula = formula;
  }
  enter(cell: Cell, v: Value) {
    const zone = this.book.zone;
    if (typeof v !== "string") return this.store(cell, v, "");
    if (v.startsWith("=")) return this.store(cell, "#ERROR!", v);
    if (cell.format === "@") return this.store(cell, v, "");
    if (v.startsWith("'")) return this.store(cell, v.slice(1), "");
    if (v.startsWith("+")) return this.store(cell, "#ERROR!", `=${v}`);
    if (/^(TRUE|FALSE)$/i.test(v)) return this.store(cell, /^t/i.test(v), "");
    if (/^\d+$/.test(v)) return this.store(cell, Number(v), "");
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
      return this.store(cell, parseIn(v, zone), "");
    }
    const month = /^(\d{4})-(\d{2})$/.exec(v);
    if (month && +month[2]! >= 1 && +month[2]! <= 12) {
      return this.store(cell, parseIn(`${v}-01`, zone), "");
    }
    if (/^\d{1,2}-\d{1,2}$/.test(v)) {
      const [m, d] = v.split("-").map((x) => x.padStart(2, "0"));
      return this.store(cell, parseIn(`2026-${m}-${d}`, zone), "");
    }
    return this.store(cell, v, "");
  }
  private last(which: 0 | 1): number {
    let max = 0;
    for (const [key, cell] of this.cells) {
      if (cell.value !== "") max = Math.max(max, +key.split(",")[which]!);
    }
    return max;
  }
  getName = () => this.name;
  getLastRow = () => this.last(0);
  getLastColumn = () => this.last(1);
  getMaxRows = () => this.maxRows;
  getMaxColumns = () => this.maxColumns;
  insertRowsAfter = (_: number, n: number) => void (this.maxRows += n);
  insertColumnsAfter = (_: number, n: number) => void (this.maxColumns += n);
  getRange = (r: number, c: number, h = 1, w = 1) =>
    new Range(this, r, c, h, w);
  getRangeList = (a1: string[]) => {
    const ranges = a1.map((a) => {
      const m = /^A(\d+)(:L\1)?$/.exec(a);
      if (!m) throw new Error("bad address");
      return this.getRange(+m[1]!, 1, 1, m[2] ? 12 : 1);
    });
    const list = {
      setBackground: () => list,
      setNumberFormat: (f: string) => {
        ranges.forEach((r) => r.setNumberFormat(f));
        return list;
      },
      insertCheckboxes: () => {
        ranges.forEach((r) => r.insertCheckboxes());
        return list;
      },
      check: () => {
        ranges.forEach((r) => r.setValue(true));
        return list;
      },
    };
    return list;
  };
  getDataRange = () =>
    this.getRange(
      1,
      1,
      Math.max(1, this.getLastRow()),
      Math.max(1, this.getLastColumn())
    );
  getFilter = () => null;
  clear = () => {
    for (const c of this.cells.values()) {
      c.value = "";
      c.formula = "";
      c.format = "General";
    }
  };
  setFrozenRows = () => undefined;
  setColumnWidth = () => undefined;
  /** Rows as objects by header, for a test to read. */
  records(): Record<string, Value>[] {
    const [head, ...rows] = this.getDataRange().getValues();
    return rows.map((r) =>
      Object.fromEntries(head!.map((h, i) => [String(h), r[i]!]))
    );
  }
  /** Types a value in, the way a person would, at a data row. */
  type(dataRow: number, header: string, v: Value) {
    const head = this.getRange(1, 1, 1, this.getLastColumn()).getValues()[0]!;
    const at = head.map(String).indexOf(header);
    if (at < 0) throw new Error(`no ${header}`);
    this.getRange(dataRow + 2, at + 1).setValue(v);
  }
}

export class FakeBook {
  tabs: FakeTab[] = [];
  constructor(
    readonly app: FakeGoogle,
    readonly name: string,
    readonly id: string,
    readonly zone: string
  ) {}
  getName = () => this.name;
  getId = () => this.id;
  getSpreadsheetTimeZone = () => this.zone;
  getSheets = () => [...this.tabs];
  getSheetByName = (n: string) => this.tabs.find((t) => t.name === n) ?? null;
  insertSheet = (n: string) => {
    if (this.getSheetByName(n)) throw new Error("tab exists");
    const tab = new FakeTab(this, n);
    this.tabs.push(tab);
    return tab;
  };
  deleteSheet = (t: FakeTab) => {
    this.tabs = this.tabs.filter((x) => x !== t);
  };
  /** For tests: a tab that must be there. */
  tab(n: string): FakeTab {
    const tab = this.getSheetByName(n);
    if (!tab) throw new Error(`no tab ${n}`);
    return tab;
  }
}

export class FakeGoogle {
  books = new Map<string, FakeBook>();
  alerts: string[] = [];
  writes: { book: string; tab: string }[] = [];
  formulasRun: string[] = [];
  properties = new Map<string, string>();
  answer: "OK" | "CANCEL" = "OK";
  promptText = "";
  /** Runs while a yes or no question is on screen. */
  whileAsking: (() => void) | null = null;
  active!: FakeBook;

  book(name: string, zone: string): FakeBook {
    const id = `invented-id-for-tests-${this.books.size + 1}`;
    const book = new FakeBook(this, name, id, zone);
    this.books.set(id, book);
    return book;
  }

  /** The global names Apps Script provides, as the script sees them. */
  globals(now: string) {
    const ui = {
      Button: { OK: "OK", CANCEL: "CANCEL" },
      ButtonSet: { OK: "OK", OK_CANCEL: "OK_CANCEL" },
      alert: (...args: string[]) => {
        this.alerts.push(args.slice(0, 2).join("\n"));
        if (args[2] === "OK_CANCEL") this.whileAsking?.();
        return this.answer;
      },
      prompt: () => ({
        getSelectedButton: () => this.answer,
        getResponseText: () => this.promptText,
      }),
    };
    const validation = () => {
      const rule: Rule = {};
      const b = {
        requireValueInRange: (r: Range) => {
          rule.list = () => r.getValues().flat();
          return b;
        },
        requireDate: () => {
          rule.date = true;
          return b;
        },
        setAllowInvalid: () => b,
        build: () => rule,
      };
      return b;
    };
    const clock = Date.parse(now);
    class FixedDate extends Date {
      constructor(...args: [] | [number | string]) {
        super(args.length ? args[0] : clock);
      }
    }
    return {
      Date: FixedDate,
      SpreadsheetApp: {
        getUi: () => ui,
        getActiveSpreadsheet: () => this.active,
        openById: (id: string) => {
          const book = this.books.get(id);
          if (!book) throw new Error("no access");
          return book;
        },
        create: (name: string) => this.book(name, "America/New_York"),
        flush: () => undefined,
        newRichTextValue: () => {
          const t = { text: "" };
          const b = {
            setText: (s: string) => {
              t.text = s;
              return b;
            },
            build: () => t,
          };
          return b;
        },
        newDataValidation: validation,
      },
      LockService: {
        getScriptLock: () => ({
          tryLock: () => true,
          releaseLock: () => undefined,
        }),
      },
      PropertiesService: {
        getScriptProperties: () => ({
          getProperty: (k: string) => this.properties.get(k) ?? null,
          setProperty: (k: string, v: string) => void this.properties.set(k, v),
        }),
      },
      Utilities: {
        formatDate: (d: Date, zone: string, format: string) => {
          if (format !== "yyyy-MM-dd HH:mm:ss") throw new Error("format");
          return zoneParts(d, zone);
        },
        parseDate: (s: string, zone: string) => parseIn(s, zone),
      },
    };
  }
}

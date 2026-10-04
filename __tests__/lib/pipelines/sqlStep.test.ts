import { describe, it, expect } from "vitest";
import { MAX_SQL_CHARS, sqlProblem, sqlWithoutQuotes } from "../../../lib/pipelines/data/sqlStep";

describe("sqlWithoutQuotes", () => {
  it("empties strings and quoted names, and drops comments, so only SQL's own words are left", () => {
    expect(sqlWithoutQuotes(`select 'drop table x' as "update", 1 -- delete everything\nfrom data /* insert */`)).toBe(`select '' as "", 1  \nfrom data  `);
    expect(sqlWithoutQuotes("select 'it''s; fine' from data")).toBe("select '' from data");
    expect(sqlWithoutQuotes('select "a ""quoted"" name" from data')).toBe('select "" from data');
  });

  it("copes with an unterminated string or comment", () => {
    expect(sqlWithoutQuotes("select 'oops")).toBe("select ''");
    expect(sqlWithoutQuotes("select 1 /* never closed")).toBe("select 1  ");
  });
});

describe("sqlProblem", () => {
  it("accepts a plain read, a WITH, a join of the connected tables, and a trailing semicolon", () => {
    expect(sqlProblem("select region, sum(revenue) as total from data group by region")).toBeNull();
    expect(sqlProblem("WITH t AS (SELECT * FROM data) SELECT * FROM t JOIN other USING (id);")).toBeNull();
    expect(sqlProblem("from data select *")).toBeNull();
    expect(sqlProblem("  \n SELECT 1 ")).toBeNull();
  });

  it("is not bothered by dangerous-looking words inside strings, names and comments", () => {
    expect(sqlProblem(`select "update", 'drop table x', "set" from data -- delete from data`)).toBeNull();
    expect(sqlProblem("select * from data where note = 'insert; into'")).toBeNull();
  });

  it("wants a query to read", () => {
    expect(sqlProblem("")).toBe("Write the query to run.");
    expect(sqlProblem("   ")).toBe("Write the query to run.");
    expect(sqlProblem("explain select 1")).toBe("The query has to read: start it with SELECT or WITH.");
    expect(sqlProblem("-- just a comment")).toBe("The query has to read: start it with SELECT or WITH.");
  });

  it("refuses more than one statement", () => {
    expect(sqlProblem("select 1; select 2")).toMatch(/Only one query/);
    expect(sqlProblem("select 1;; ")).toBeNull();
  });

  it("refuses anything that changes things, loads things or runs commands", () => {
    for (const bad of [
      "select 1 where exists (select 1) union all select * from (drop table data)",
      "with x as (select 1) insert into data select * from x",
      "select * from data; drop table data",
      "attach 'x.db' as other_db",
      "copy (select * from data) to 'out.csv'",
      "select * from data where 1=1 and (select 1) = 1 limit 1; pragma enable_profiling",
      "select 1 from data order by 1 -- ok\n; set threads = 1",
      "with x as (select * from data) update data set a = 1",
      "select * from data cross join (load httpfs)",
    ]) {
      expect(sqlProblem(bad), bad).not.toBeNull();
    }
    expect(sqlProblem("with x as (select 1) delete from data")).toMatch(/DELETE/);
    expect(sqlProblem("select * from data where a in (select 1) install httpfs")).toMatch(/INSTALL/);
  });

  it("refuses functions that read files, addresses or the engine's catalogue", () => {
    expect(sqlProblem("select * from read_csv('https://example.com/x.csv')")).toMatch(/read_csv\(\) isn't allowed/);
    expect(sqlProblem("select * from READ_PARQUET ( 'x' )")).toMatch(/isn't allowed/);
    expect(sqlProblem("select * from glob('*')")).toMatch(/glob\(\)/);
    expect(sqlProblem("select * from duckdb_tables()")).toMatch(/duckdb_tables\(\)/);
    expect(sqlProblem("select * from query('select 1')")).toMatch(/query\(\)/);
  });

  it("limits the length", () => {
    expect(sqlProblem(`select ${"1, ".repeat(MAX_SQL_CHARS)} 1`)).toMatch(/limited to 20,000/);
  });
});

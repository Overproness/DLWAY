// A formula for every function added with the Excel-parity library (lib/formula/library/), over the awkward table of formulaFuzz.ts, so the coverage test sees that each one is
// tried. None of them has a SQL or pandas translation yet: they are listed as such, with the reason, in formulaCoverage.test.ts.
export const LIBRARY_FORMULAS: { formula: string; tolerance?: number }[] = [
  // math
  "GCD([i], 12)", "LCM([i], 4)", "FACT(ABS([i]))", "FACTDOUBLE(ABS([i]))", "COMBIN(10, ABS([i]))", "COMBINA(5, ABS([i]))", "PERMUT(10, ABS([i]))", "PERMUTATIONA(3, ABS([i]))", "MULTINOMIAL(2, 3, ABS([i]))",
  "EVEN([n])", "ODD([n])", "CEILING.MATH([n], 5)", "FLOOR.MATH([n], 5)", "ASIN([n] / 10)", "ACOS([n] / 10)", "ATAN([n])", "ATAN2([n], [i])", "SINH([n] / 10)", "COSH([n] / 10)", "TANH([n])",
  "ASINH([n])", "ACOSH(ABS([n]) + 1)", "ATANH([n] / 1000)", "RADIANS([n])", "DEGREES([n])", "SQRTPI(ABS([n]))", "ROMAN(ABS([i]))", 'ARABIC("MMXXIV")', "BASE(ABS([i]), 16)", 'DECIMAL("FF", 16)', "SUMSQ([n])",
  // logic and information
  "ISEVEN([i])", "ISODD([i])", "ISLOGICAL([b])", "ISNONTEXT([t])", "N([b])", "T([t])", "IF(TRUE(), 1, 0)", "IF(FALSE(), 1, 0)", "ISNA([n])", "IFNA([n], 0)", "ISERROR([n] / [i])", "ZN([n])", "NULLIF([i], 0)",
  "STR([n])", "FLOAT([t])", "LET(x, [n], y, [i], x * y)", "NA()",
  // text
  "CHAR(65 + ABS([i]))", "CODE([t])", "UNICHAR(65 + ABS([i]))", "UNICODE([t])", 'SUBSTITUTE([t], "a", "b", 2)', 'NUMBERVALUE([t], ".", ",")', "FIXED([n], 1)", "DOLLAR([n])", 'REGEXTEST([t], "^[0-9]+$")', 'FINDNTH([t], "a", 1)',
  "REMOVEACCENTS([u])", "NORMALIZE([u])", "HTMLDECODE([t])", "STRIPHTML([t])", "FIXENCODING([u])", "REMOVEEMOJI([u])", 'TEXTCOUNT([t], "a")', "PHONE([t])",
  // dates
  "EDATE([d], 1)", "ISOWEEKNUM([d])", "ISOYEAR([d])", "NETWORKDAYS([d], [e])", 'NETWORKDAYS.INTL([d], [e], "0000011")', "WORKDAY([d], 3)", "WORKDAY.INTL([d], 3, 11)", "YEARFRAC([d], [e])", "DAYS([e], [d])", "DAYS360([d], [e])",
  'DATEDIF([d], [e], "YM")', "TIME(ABS([i]), 30, 0)", 'TIMEVALUE("6:00 PM")', "DATESERIAL([d])", "DATEFROMSERIAL(45296 + [i])", "UNIXTIME([d])", "FROMUNIXTIME(86400 * [i])", 'DATEPART("quarter", [d])', 'DATENAME("month", [d])',
  "MAKEDATE(2024, 3, ABS([i]))", "ISDATE([d])", "FISCALYEAR([d], 4)", "FISCALQUARTER([d], 4)", "FISCALMONTH([d], 4)", 'CONVERTTZ([d], "UTC", "America/New_York")', 'TZOFFSET([d], "America/New_York")', "WEEKNUM([d], 1)", "WEEKDAY([d], 3)",
  // whole columns
  "SUMPRODUCT([n], [i])", "LARGE([n], 2)", "SMALL([n], 2)", "RANK.EQ([n], [n])", "RANK.AVG([n], [n])", "PERCENTRANK.INC([n], 1)", "PERCENTRANK.EXC([n], 1)", "QUARTILE.INC([n], 3)", "QUARTILE.EXC([n], 3)", "PERCENTILE.EXC([n], 0.5)",
  "MODE.SNGL([i])", "GEOMEAN(ABS([n]) + 1)", "HARMEAN(ABS([n]) + 1)", "TRIMMEAN([n], 0.2)", "AVEDEV([n])", "DEVSQ([n])", "SKEW([n])", "SKEW.P([n])", "KURT([n])", "COVARIANCE.S([n], [i])", "COVARIANCE.P([n], [i])", "PEARSON([n], [i])",
  "RSQ([n], [i])", "SLOPE([n], [i])", "INTERCEPT([n], [i])", "STEYX([n], [i])", "FORECAST.LINEAR(3, [n], [i])", "T.TEST([n], [i], 2, 3)", "F.TEST([n], [i])", "Z.TEST([n], 1)", "CHISQ.TEST(ABS([n]) + 1, ABS([i]) + 1)",
  'SUMIFS([n], [t], "Yes")', 'AVERAGEIFS([n], [t], "Yes")', 'MINIFS([n], [t], "Yes")', 'MAXIFS([n], [t], "Yes")', 'COUNTIFS([t], "Yes", [b], TRUE)', "SUMX([n] * [i])", "AVERAGEX([n] * [i])", "MINX([n] * [i])", "MAXX([n] * [i])",
  "COUNTX([n] * [i])", "COUNTAX([t])", "PRODUCTX(1 + [i] / 100)", "MEDIANX([n] * [i])", 'CONCATENATEX([t], ", ")',
  // statistics
  "NORM.DIST([n], 0, 1, TRUE)", "NORM.INV(ABS([n]) / 100, 0, 1)", "NORM.S.DIST([n], TRUE)", "NORM.S.INV(ABS([n]) / 100)", "NORMSDIST([n])", "GAUSS([n])", "PHI([n])", "LOGNORM.DIST(ABS([n]) + 1, 0, 1, TRUE)", "LOGNORM.INV(ABS([n]) / 100, 0, 1)",
  "T.DIST([n], 8, TRUE)", "T.DIST.2T(ABS([n]), 8)", "T.DIST.RT([n], 8)", "T.INV(ABS([n]) / 100, 8)", "T.INV.2T(ABS([n]) / 100, 8)", "TDIST(ABS([n]), 8, 2)", "CHISQ.DIST(ABS([n]), 3, TRUE)", "CHISQ.DIST.RT(ABS([n]), 3)",
  "CHISQ.INV(ABS([n]) / 100, 3)", "CHISQ.INV.RT(ABS([n]) / 100, 3)", "F.DIST(ABS([n]), 4, 10, TRUE)", "F.DIST.RT(ABS([n]), 4, 10)", "F.INV(ABS([n]) / 100, 4, 10)", "F.INV.RT(ABS([n]) / 100, 4, 10)",
  "BINOM.DIST(ABS([i]), 20, 0.4, TRUE)", "BINOM.INV(20, 0.4, ABS([n]) / 100)", "BINOM.DIST.RANGE(20, 0.4, 2, ABS([i]))", "POISSON.DIST(ABS([i]), 3, TRUE)", "EXPON.DIST(ABS([n]), 2, TRUE)", "GAMMA.DIST(ABS([n]), 3, 2, TRUE)",
  "GAMMA.INV(ABS([n]) / 100, 3, 2)", "GAMMALN(ABS([n]) + 1)", "GAMMALN.PRECISE(ABS([n]) + 1)", "GAMMA(ABS([n]) + 1)", "BETA.DIST(ABS([n]) / 100, 2, 3, TRUE)", "BETA.INV(ABS([n]) / 100, 2, 3)", "WEIBULL.DIST(ABS([n]), 2, 1, TRUE)",
  "HYPGEOM.DIST(ABS([i]), 12, 8, 20, TRUE)", "NEGBINOM.DIST(ABS([i]), 2, 0.4, TRUE)", "CONFIDENCE.NORM(0.05, 2.5, ABS([i]) + 2)", "CONFIDENCE.T(0.05, 2.5, ABS([i]) + 2)", "ERF([n])", "ERF.PRECISE([n])", "ERFC([n])", "ERFC.PRECISE([n])",
  "STANDARDIZE([n], 1, 2)",
  // finance
  "PMT(0.05 / 12, 36, [n] * 1000)", "PV(0.05 / 12, 36, [n])", "FV(0.05 / 12, 36, [n])", "NPER(0.05 / 12, -100, ABS([n]) * 100 + 1000)", "RATE(36, -100, ABS([n]) * 100 + 3000)", "IPMT(0.05 / 12, 1, 36, [n] * 1000)", "PPMT(0.05 / 12, 1, 36, [n] * 1000)",
  "ISPMT(0.05, 1, 36, [n] * 1000)", "CUMIPMT(0.05 / 12, 36, ABS([n]) * 1000 + 1, 1, 12, 0)", "CUMPRINC(0.05 / 12, 36, ABS([n]) * 1000 + 1, 1, 12, 0)", "SLN([n] * 100, 1, 5)", "SYD(ABS([n]) * 100 + 10, 1, 5, 1)", "DDB(ABS([n]) * 100 + 10, 1, 5, 1)",
  "DB(ABS([n]) * 100 + 10, 1, 5, 1)", "EFFECT(0.12, 12)", "NOMINAL(0.12, 12)", "PDURATION(0.05, 1000, 2000)", "RRI(5, 1000, 2000)", "DOLLARDE(1.08, 16)", "DOLLARFR(1.5, 16)", "NPV(0.1, [n])", "IRR(-1000, 300, 420, 680)", "MIRR([n], 0.1, 0.12)",
  "XNPV(0.1, [n], [d])", "XIRR([n], [d])",
  // engineering and bonds
  "DELTA([i], 2)", "GESTEP([n], 0)", "BIN2DEC(\"1100100\")", "BIN2OCT(\"1001\", 4)", "BIN2HEX(\"11111011\", 4)", "OCT2DEC(\"54\")", "OCT2BIN(\"3\", 3)", "OCT2HEX(\"100\", 4)", "DEC2BIN(ABS([i]), 10)", "DEC2OCT(ABS([i]))", "DEC2HEX(ABS([i]), 4)", "HEX2BIN(\"F\", 8)", "HEX2OCT(\"F\", 3)", "HEX2DEC(\"A5\")", "BITAND(ABS([i]), 25)", "BITOR(ABS([i]), 10)", "BITXOR(ABS([i]), 3)", "BITLSHIFT(ABS([i]), 2)", "BITRSHIFT(ABS([i]), 1)", "CONVERT(ABS([n]), \"mi\", \"km\")", "CONVERT([n], \"C\", \"F\")", "COMPLEX([n], [i])", "IMREAL(\"3+4i\")", "IMAGINARY(\"3+4i\")", "IMABS(\"3+4i\")", "IMARGUMENT(\"3+4i\")", "IMCONJUGATE(\"3+4i\")", "IMSQRT(\"-4\")", "IMEXP(\"1+i\")", "IMLN(\"3+4i\")", "IMSUM(\"3+4i\", \"5-3i\")", "IMSUB(\"13+4i\", \"5+3i\")", "IMPRODUCT(\"3+4i\", \"5-3i\")", "IMDIV(\"-238+240i\", \"10+24i\")", "IMPOWER(\"2+3i\", 2)", "COUPPCD([d], \"2031-11-15\", 2, 1)", "COUPNCD([d], \"2031-11-15\", 2, 1)", "COUPNUM([d], \"2031-11-15\", 2, 1)", "COUPDAYBS([d], \"2031-11-15\", 2, 1)", "COUPDAYS([d], \"2031-11-15\", 2, 1)", "COUPDAYSNC([d], \"2031-11-15\", 2, 1)", "PRICE([d], \"2031-11-15\", 0.0575, 0.065, 100, 2, 0)", "YIELD([d], \"2031-11-15\", 0.0575, 95.04287, 100, 2, 0)", "DURATION([d], \"2031-01-01\", 0.08, 0.09, 2, 1)", "MDURATION([d], \"2031-01-01\", 0.08, 0.09, 2, 1)", "ACCRINT(\"1999-03-01\", \"2008-08-31\", [d], 0.1, 1000, 2, 0)", "ACCRINTM(\"1999-04-01\", [d], 0.1, 1000, 3)", "DISC([d], \"2031-06-15\", 97.975, 100, 1)", "PRICEDISC([d], \"2031-03-01\", 0.0525, 100, 2)", "INTRATE([d], \"2031-05-15\", 1000000, 1014420, 2)", "RECEIVED([d], \"2031-05-15\", 1000000, 0.0575, 2)", "TBILLPRICE([d], \"2031-06-01\", 0.09)", "TBILLYIELD([d], \"2031-06-01\", 98.45)", "TBILLEQ([d], \"2031-06-01\", 0.0914)",
  // exponential smoothing
  "FORECAST.ETS([d], [n], [d])", "FORECAST.ETS(\"2030-01-01\", [n], [d])", "FORECAST.ETS.CONFINT(\"2030-01-01\", [n], [d], 0.9)", "FORECAST.ETS.SEASONALITY([n], [d])", "FORECAST.ETS.STAT([n], [d], 7)",
  // spatial, URLs and who is working
  "MAKEPOINT([n], [i])", "MAKELINE(MAKEPOINT(10, 20), MAKEPOINT([n], [i]))", "DISTANCE(MAKEPOINT(0, 0), MAKEPOINT([n], [i]), \"km\")", "BUFFER(MAKEPOINT(10, 20), ABS([n]) + 1, \"km\")", "INTERSECTS(MAKEPOINT([n], [i]), BUFFER(MAKEPOINT(10, 20), 1000, \"km\"))", "AREA(BUFFER(MAKEPOINT(10, 20), ABS([n]) + 1, \"km\"), \"km\")", "PERIMETER(BUFFER(MAKEPOINT(10, 20), ABS([n]) + 1, \"km\"), \"km\")", "ENCODEURL([t])", "FILTERXML(\"<a><b>x</b></a>\", \"//b\")", "VALUETOTEXT([t], 1)", "INSET([t], \"a\", \"b\")", "INSET([t], \"a\\u001fb\")", "USERNAME()", "FULLNAME()", "ISMEMBEROF(\"Managers\")",
  // subtotals by number
  "SUBTOTAL(9, [n])", "SUBTOTAL(101, [i])", "SUBTOTAL(7, [n])", "AGGREGATE(14, 6, [n], 2)", "AGGREGATE(12, 6, [i])", "AGGREGATE(17, 4, [n], 1)",
  // table calculations
  "WINDOW_SUM([n], -2, 0)", "WINDOW_AVG([n], -1, 1)", "WINDOW_MIN([n], -2, 2)", "WINDOW_MAX([i])", "WINDOW_COUNT([n], 0, 3)", "RANK_DENSE([n])", "RANK_MODIFIED([n], FALSE)", "RANK_UNIQUE([i])",
  // models inside a calculation
  "MODEL_QUANTILE(0.9, [n], [i])", "MODEL_PERCENTILE([n], [i])",
  // lookups within the table
  "MATCH([n], [n], 0)", "XMATCH([t], [t])", "INDEX([t], 3)", 'XLOOKUP([t], [t], [u], "none")', "LOOKUP([n], [n], [t])", 'CHOOSE(2 + ABS([i]) % 2, "a", "b", "c")',
].map((formula) => (typeof formula === "string" ? { formula } : formula));

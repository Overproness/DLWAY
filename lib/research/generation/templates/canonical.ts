/** ECMAScript-compatible JSON numbers for the portable configuration/hash contract. */
export const PYTHON_CANONICAL = String.raw`def canonical(value):
    from decimal import Decimal
    def number(item):
        if not math.isfinite(item): raise ValueError("Nonfinite canonical number")
        if item == 0: return "0"
        if isinstance(item, int): return str(item)
        text = repr(item).lower()
        if 1e-6 <= abs(item) < 1e21:
            return format(Decimal(text), "f").rstrip("0").rstrip(".") if "." in format(Decimal(text), "f") else format(Decimal(text), "f")
        mantissa, exponent = text.split("e")
        if mantissa.endswith(".0"): mantissa = mantissa[:-2]
        power = int(exponent)
        return mantissa + "e" + ("+" if power >= 0 else "-") + str(abs(power))
    if value is None: return "null"
    if value is True: return "true"
    if value is False: return "false"
    if isinstance(value, (int, float)): return number(value)
    if isinstance(value, str): return json.dumps(value, ensure_ascii=False)
    if isinstance(value, list): return "[" + ",".join(canonical(item) for item in value) + "]"
    if isinstance(value, dict):
        keys = sorted(value, key=lambda key: key.encode("utf-16be"))
        return "{" + ",".join(canonical(key) + ":" + canonical(value[key]) for key in keys) + "}"
    raise TypeError("Unsupported canonical value")
`;

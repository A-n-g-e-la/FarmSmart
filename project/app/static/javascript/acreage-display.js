/* Presentation only. Never pass rounded display values to calculations. */
globalThis.FarmAdvisArea = {
  format(value, withUnit = true) {
    const text = String(value);
    if (!/^[0-9]+(?:\.[0-9]{1,6})?$/.test(text)) return "Not recorded";
    const [whole, fraction = ""] = text.split(".");
    const millionths = BigInt(whole) * 1000000n + BigInt(fraction.padEnd(6, "0"));
    const thousandths = (millionths + 500n) / 1000n;
    const display = `${thousandths / 1000n}.${String(thousandths % 1000n).padStart(3, "0")}`;
    return display + (withUnit ? " acres" : "");
  }
};

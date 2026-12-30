export function toLatinDigits(value) {
  return String(value ?? "")
    .replace(/[٠-٩]/g, digit =>
      String(digit.charCodeAt(0) - 1632)
    )
    .replace(/[۰-۹]/g, digit =>
      String(digit.charCodeAt(0) - 1776)
    )
    .replace(/٫/g, ".")
    .replace(/٬/g, "");
}

export function toArabicDigits(value) {
  return String(value ?? "").replace(/[0-9]/g, digit =>
    "٠١٢٣٤٥٦٧٨٩"[Number(digit)]
  );
}

export function parseNum(value) {
  const normalized = toLatinDigits(value).trim();

  if (!normalized || normalized === "." || normalized === "-") {
    return 0;
  }

  const number = Number(normalized);
  return Number.isFinite(number) ? number : 0;
}

export function formatQty(value) {
  const normalized = toLatinDigits(value).trim();

  if (!normalized) return "";

  // حذف الأصفار العشرية الزائدة فقط، دون تقريب.
  if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) {
    return normalized;
  }

  const formatted = normalized
    .replace(/(\.\d*?)0+$/, "$1")
    .replace(/\.$/, "");

  return toArabicDigits(formatted);
}

export function initNumberInputs(root = document) {
  if (!root) return;

  const selector =
    'input[type="number"], input[inputmode="decimal"]';

  const inputs = [];

  if (root.matches?.(selector)) {
    inputs.push(root);
  }

  inputs.push(...root.querySelectorAll(selector));

  inputs.forEach(input => {
    if (input.dataset.numberInputInitialized === "true") return;

    const isQuantity = input.name === "qty";
    const originalValue = input.value;

    input.type = "text";
    input.inputMode = "decimal";
    input.dir = "ltr";
    input.autocomplete = "off";

    input.dataset.numberInputInitialized = "true";

    if (originalValue !== "") {
      input.value = isQuantity
        ? formatQty(originalValue)
        : toArabicDigits(originalValue);
    }

    input.addEventListener("input", () => {
      const cursor = input.selectionStart;
      const original = input.value;
      const formatted = toArabicDigits(toLatinDigits(original));

      if (formatted !== original) {
        const offset = original.length - (cursor ?? original.length);

        input.value = formatted;

        const position = Math.max(0, formatted.length - offset);
        input.setSelectionRange(position, position);
      }
    });
  });
}

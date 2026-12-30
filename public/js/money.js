const moneyFormatter = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const headlineFormatter = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2
});

const quantityFormatter = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 3
});

function numeric(value) {
  const result = Number(value);
  return Number.isFinite(result) ? result : 0;
}

export function money(value) {
  return moneyFormatter.format(numeric(value));
}

export function headline(value) {
  const amount = numeric(value);

  // Whole when there are no piastres, two decimals when there are.
  return Number.isInteger(amount)
    ? headlineFormatter.format(amount)
    : moneyFormatter.format(amount);
}

export function quantity(value) {
  return quantityFormatter.format(numeric(value));
}

export function digits(value) {
  return String(value ?? '').replace(/[٠-٩۰-۹]/g, character => {
    const code = character.charCodeAt(0);

    if (code >= 0x0660 && code <= 0x0669) {
      return String(code - 0x0660);
    }

    return String(code - 0x06f0);
  });
}

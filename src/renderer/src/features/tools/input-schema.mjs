import { isADBSerial } from "../../../../shared/product-run-contract.mjs";

const constraintsByType = {
  string: ["minLength", "maxLength"],
  integer: ["minimum", "maximum"],
  number: ["minimum", "maximum"],
  boolean: [],
};

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function readInputFields(schema) {
  if (!isObject(schema) || Object.keys(schema).length !== 4 || schema.type !== "object" ||
      schema.additionalProperties !== false || !isObject(schema.properties) ||
      !Array.isArray(schema.required)) return null;
  const names = Object.keys(schema.properties).sort();
  const required = new Set(schema.required);
  if (names.length > 100 || required.size !== schema.required.length ||
      schema.required.some((name) => !names.includes(name))) return null;

  const fields = [];
  for (const name of names) {
    const field = schema.properties[name];
    if (!/^[a-z][a-zA-Z0-9]{0,99}$/.test(name) || !isObject(field) ||
        !Object.hasOwn(constraintsByType, field.type)) return null;
    const allowed = constraintsByType[field.type];
    if (Object.keys(field).some((key) => key !== "type" && !allowed.includes(key))) return null;
    const [min, max] = allowed.map((key) => field[key]);
    const validBound = field.type === "string"
      ? (value) => Number.isInteger(value) && value >= 0 && value <= 10_000
      : field.type === "integer" ? Number.isSafeInteger : Number.isFinite;
    if (allowed.some((key) => Object.hasOwn(field, key) && !validBound(field[key])) ||
        (min !== undefined && max !== undefined && min > max)) return null;
    fields.push({ name, type: field.type, required: required.has(name), min, max });
  }
  return fields;
}

export function validateDeviceInputs(fields, draft) {
  const entries = [];
  const errors = {};
  for (const { name, type, required, min, max } of fields) {
    const raw = Object.hasOwn(draft, name) ? draft[name] : undefined;
    if (raw === undefined) {
      if (required) errors[name] = "Required.";
      continue;
    }
    let value = raw;
    if (type === "integer" || type === "number") {
      const literal = type === "integer"
        ? /^[+-]?\d+$/ : /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
      if (typeof raw !== "string" || !literal.test(raw)) {
        errors[name] = type === "integer" ? "Enter a safe integer." : "Enter a finite number.";
        continue;
      }
      value = Number(raw);
      if (!Number.isFinite(value) || (type === "integer" && !Number.isSafeInteger(value))) {
        errors[name] = type === "integer" ? "Enter a safe integer." : "Enter a finite number.";
        continue;
      }
    } else if (typeof raw !== type) {
      errors[name] = type === "string" ? "Enter text." : "Select true or false.";
      continue;
    }
    const measured = type === "string" ? value.length : value;
    if (min !== undefined && measured < min) {
      errors[name] = type === "string" ? `Minimum length is ${min}.` : `Minimum is ${min}.`;
    } else if (max !== undefined && measured > max) {
      errors[name] = type === "string" ? `Maximum length is ${max}.` : `Maximum is ${max}.`;
    } else {
      entries.push([name, value]);
    }
  }
  return { inputs: Object.fromEntries(entries), errors };
}

export function validateRunDevices(fields, serials, inventory, drafts) {
  const selected = new Set(serials);
  if (!selected.size || selected.size !== serials.length) return null;

  const ready = new Set(inventory.filter(({ usable }) => usable).map(({ id }) => id));
  const devices = [];
  for (const adbSerial of selected) {
    if (!isADBSerial(adbSerial) || !ready.has(adbSerial)) return null;
    const { inputs, errors } = validateDeviceInputs(fields, drafts.get(adbSerial) ?? {});
    if (Object.keys(errors).length > 0) return null;
    devices.push({ adbSerial, inputs });
  }
  return devices;
}

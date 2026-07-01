/**
 * Defence-in-depth against leaking secrets into logs / responses / events.
 *
 * The domain model deliberately never stores secrets, but requests may still
 * carry them (e.g. an attacker probing extra fields). Any key whose name looks
 * sensitive is masked before the value is logged.
 */
const SENSITIVE_KEY =
  /(token|secret|password|authorization|email|api[_-]?key|storage[_-]?key|signed[_-]?url|provider[_-]?url|credential|cookie)/i;

export const REDACTED = '[REDACTED]';

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) return value;

  if (Array.isArray(value)) {
    return value.map((v) => redact(v, depth + 1));
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY.test(k) ? REDACTED : redact(v, depth + 1);
    }
    return out;
  }

  return value;
}

import { redact, REDACTED } from './redaction';

describe('redact', () => {
  it('masks sensitive keys at any depth', () => {
    const input = {
      id: 'pub_1',
      token: 'secret-token',
      nested: {
        email: 'a@b.com',
        signedUrl: 'https://x',
        keep: 'ok',
      },
      list: [{ apiKey: 'k' }, { safe: 1 }],
    };
    const out = redact(input) as any;

    expect(out.id).toBe('pub_1');
    expect(out.token).toBe(REDACTED);
    expect(out.nested.email).toBe(REDACTED);
    expect(out.nested.signedUrl).toBe(REDACTED);
    expect(out.nested.keep).toBe('ok');
    expect(out.list[0].apiKey).toBe(REDACTED);
    expect(out.list[1].safe).toBe(1);
  });

  it('matches storage keys, provider urls and passwords case-insensitively', () => {
    const out = redact({
      Storage_Key: 'x',
      PROVIDER_URL: 'y',
      Password: 'z',
    }) as any;
    expect(out.Storage_Key).toBe(REDACTED);
    expect(out.PROVIDER_URL).toBe(REDACTED);
    expect(out.Password).toBe(REDACTED);
  });

  it('passes through primitives and null', () => {
    expect(redact(null)).toBeNull();
    expect(redact('plain')).toBe('plain');
    expect(redact(42)).toBe(42);
  });
});

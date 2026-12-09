import { describe, it, expect } from 'vitest';
import { sanitizePlainText, sanitizeHttpsUrl } from '../../src/util/sanitize.js';

describe('sanitize helpers', () => {
  it('strips angle brackets, control characters, trims, and enforces max length', () => {
    expect(sanitizePlainText('  <b>Hi\u0000\u001F\u007F</b>  ', 40)).toBe('bHi/b');
    expect(sanitizePlainText('1234567890', 5)).toBe('12345');
    expect(sanitizePlainText(null, 20)).toBe('');
  });

  it('accepts https URLs and rejects http, javascript, data, and invalid URLs', () => {
    expect(sanitizeHttpsUrl('https://example.com/logo.png')).toBe('https://example.com/logo.png');
    expect(sanitizeHttpsUrl('http://insecure.example/x.png')).toBe('');
    expect(sanitizeHttpsUrl('javascript:alert(1)')).toBe('');
    expect(sanitizeHttpsUrl('data:text/html,<script>alert(1)</script>')).toBe('');
    expect(sanitizeHttpsUrl('not a url')).toBe('');
    expect(sanitizeHttpsUrl('')).toBe('');
  });
});

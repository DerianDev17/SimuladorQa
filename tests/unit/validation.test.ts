import { describe, expect, it } from 'vitest';
import { isRevision, isUtcTimestamp, isUuid } from '../../packages/domain/src/validation';
import * as catalogs from '../../packages/domain/src/catalogs';

describe('validadores estructurales compartidos', () => {
  it('conserva los exports públicos de catálogos', () => {
    expect(catalogs.isUuid).toBe(isUuid);
    expect(catalogs.isRevision).toBe(isRevision);
    expect(catalogs.isUtcTimestamp).toBe(isUtcTimestamp);
  });

  it.each([
    'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee1',
    'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEE1',
    // Historical identifiers are checked structurally, without version/variant policy.
    [8, 4, 4, 4, 12].map((length) => '0'.repeat(length)).join('-'),
    'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
  ])('conserva el UUID estructural %s sin normalizarlo', (value) => {
    expect(isUuid(value)).toBe(true);
  });

  it.each([
    undefined,
    null,
    1,
    {},
    [],
    '',
    'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee',
    'gaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee1',
    'aaaaaaaabbbb4ccc8dddeeeeeeeeeee1',
    ' aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee1',
    'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee1 ',
  ])('rechaza UUID inválido: %j', (value) => {
    expect(isUuid(value)).toBe(false);
  });

  it.each([1, 2, Number.MAX_SAFE_INTEGER])('acepta revisión %s', (value) => {
    expect(isRevision(value)).toBe(true);
  });

  it.each([undefined, null, '1', {}, 0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
    'rechaza revisión inválida: %j',
    (value) => {
      expect(isRevision(value)).toBe(false);
    },
  );

  it.each(['2026-11-30T12:34:56.789Z', '2024-02-29T00:00:00.000Z'])(
    'acepta UTC canónico: %s',
    (value) => {
      expect(isUtcTimestamp(value)).toBe(true);
    },
  );

  it.each([
    undefined,
    null,
    0,
    new Date('2026-11-30T00:00:00.000Z'),
    {},
    '',
    'invalid',
    '2026-11-30',
    '2026-11-30T12:34:56Z',
    '2026-11-30T12:34:56.000',
    '2026-11-30T12:34:56.000+00:00',
    '2026-11-30T07:34:56.000-05:00',
    '2026-02-29T00:00:00.000Z',
    '2026-11-30T24:00:00.000Z',
    '2026-11-30T12:34:56.0000Z',
  ])('rechaza fechas inválidas o no canónicas: %j', (value) => {
    expect(isUtcTimestamp(value)).toBe(false);
  });
});

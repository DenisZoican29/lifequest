import { describe, expect, it } from 'vitest';

import { tapGuard } from '../src/ui/tap-guard';

describe('tapGuard', () => {
  it('ignores a quick second tap, then allows the next one', () => {
    let t = 1000;
    const allow = tapGuard(700, () => t);
    expect(allow()).toBe(true);
    t += 300;
    expect(allow()).toBe(false);
    t += 399;
    expect(allow()).toBe(false);
    t += 1;
    expect(allow()).toBe(true);
  });
});

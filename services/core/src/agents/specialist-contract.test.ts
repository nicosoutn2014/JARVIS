import { describe, expect, it } from 'vitest';
import { isWriterAgent, loadSpecialistContract } from './load.js';

describe('specialist contract', () => {
  it('loads SPECIALIST.md with result JSON rules', () => {
    const c = loadSpecialistContract();
    expect(c.id).toBe('specialist-contract');
    expect(c.body).toMatch(/SpecialistResult|"status"/i);
    expect(c.body).toMatch(/done/);
    expect(c.body).toMatch(/"data"/);
  });

  it('marks only mutating agents as writers', () => {
    expect(isWriterAgent('spec')).toBe(true);
    expect(isWriterAgent('coding')).toBe(true);
    expect(isWriterAgent('documentation')).toBe(true);
    expect(isWriterAgent('web')).toBe(false);
    expect(isWriterAgent('discovery')).toBe(false);
    expect(isWriterAgent('stats')).toBe(false);
    expect(isWriterAgent('architecture')).toBe(false);
  });
});

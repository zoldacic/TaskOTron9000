import { budgetProgress } from './budget-util';

const row = (planned: number, actual: number, expected: number | null = null) =>
  ({ planned, actual, diff: actual - planned, expected, paceDiff: expected === null ? null : actual - expected });

describe('budgetProgress', () => {
  it('fills the part of the plan that is used, with a mark for today', () => {
    expect(budgetProgress(row(-200, -50, -100))).toEqual({ percent: 25, fill: 0.25, over: 0, mark: 0.5, state: 'ok' });
    expect(budgetProgress(row(-200, -150, -100))!.state).toBe('fast');
    expect(budgetProgress(row(-200, -150))).toMatchObject({ mark: null, state: 'ok' });
  });
  it('shrinks the plan to make room for what is past it', () => {
    expect(budgetProgress(row(-100, -400, -100))).toEqual({ percent: 400, fill: 0.25, over: 0.75, mark: 0.25, state: 'over' });
  });
  it('is not over at exactly the plan', () => expect(budgetProgress(row(-100, -100.2))).toMatchObject({ over: 0, state: 'ok' }));
  it('never calls income over', () => {
    expect(budgetProgress(row(100, 125, 100))).toEqual({ percent: 125, fill: 1, over: 0, mark: 0.8, state: 'income' });
  });
  it('counts money the other way as nothing used, and has no bar without a plan', () => {
    expect(budgetProgress(row(-100, 30))).toMatchObject({ percent: 0, fill: 0, state: 'ok' });
    expect(budgetProgress(row(0, -30))).toBeNull();
  });
});

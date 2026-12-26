import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';
import { BankAccount } from '../models';

// The import view starts with the bank account chosen last time, as long as it still exists.
describe('TaskStore import: remembered bank account', () => {
  const account = (id: string): BankAccount => ({ id, name: id.toUpperCase(), taskCount: 0 });
  let accounts: BankAccount[];

  /** A new store, as after reloading the page. */
  const reload = async (): Promise<TaskStore> => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: ApiService, useValue: { getBankAccounts: () => of(accounts) } }],
    });
    const store = TestBed.inject(TaskStore);
    await store.refreshBankAccounts();
    return store;
  };

  beforeEach(() => {
    localStorage.clear();
    accounts = [account('b1'), account('b2')];
  });

  it('starts empty with several accounts and nothing remembered', async () => {
    expect((await reload()).importAccountId()).toBeNull();
  });

  it('keeps the last choice after a reload', async () => {
    (await reload()).setImportAccount('b2');
    expect((await reload()).importAccountId()).toBe('b2');
  });

  it('forgets an account that no longer exists', async () => {
    (await reload()).setImportAccount('b2');
    accounts = [account('b1'), account('b3')];
    expect((await reload()).importAccountId()).toBeNull();
    expect(localStorage.getItem('tot.importAccount')).toBeNull();
  });

  it('chooses the only account there is', async () => {
    accounts = [account('b1')];
    expect((await reload()).importAccountId()).toBe('b1');
  });
});

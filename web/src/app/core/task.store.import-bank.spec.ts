import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';
import { BankAccount, ImportCommitRow } from '../models';
import { accountIsAtBank } from './bank-import';

// A bank's file decides which account it can be imported to.
describe('TaskStore import: account follows the file', () => {
  const account = (id: string, name: string): BankAccount => ({ id, name, taskCount: 0 });
  let accounts: BankAccount[];
  let committed: ImportCommitRow[][];
  let store: TaskStore;

  const start = async (list: BankAccount[], chosen: string | null = null): Promise<void> => {
    accounts = list;
    await store.refreshBankAccounts();
    store.setImportAccount(chosen);
  };

  beforeEach(() => {
    localStorage.clear();
    committed = [];
    TestBed.configureTestingModule({
      providers: [{ provide: ApiService, useValue: {
        getBankAccounts: () => of([...accounts]),
        getTodos: () => of([]),
        addBankAccount: (name: string) => { const a = account('new', name); accounts = [...accounts, a]; return of(a); },
        parseImport: () => of([{ key: 0, title: 'ICA', date: '2026-12-01', amount: -1, ok: true, catIds: [], mainId: 'm' }]),
        commitImport: (rows: ImportCommitRow[]) => { committed.push(rows); return of([]); },
        bulkDeleteTodos: () => of({ deleted: 1 }),
      } }],
    });
    store = TestBed.inject(TaskStore);
    store.mains.set([{ id: 'm', name: 'M' }]);
  });

  const seb = account('s', 'SEB Main');
  const okq8 = account('o', 'OKQ8');

  it('matches the bank as a whole word in the account name', () => {
    expect(accountIsAtBank('SEB Main', 'SEB')).toBe(true);
    expect(accountIsAtBank('Visa (okq8)', 'OKQ8')).toBe(true);
    expect(accountIsAtBank('Sebastian', 'SEB')).toBe(false);
  });

  it('switches to the file’s bank and refuses another bank’s account', async () => {
    await start([seb, okq8], 's');
    expect(store.startBankFile('OKQ8')).toBe(true);
    expect(store.importAccountId()).toBe('o');
    store.setImportAccount('s');
    expect(store.importAccountId()).toBe('o');
  });

  it('lets the user pick between several accounts at the same bank', async () => {
    await start([seb, account('s2', 'SEB Spar'), okq8], 'o');
    store.startBankFile('SEB');
    expect(store.importAccountChoices().map((a) => a.id)).toEqual(['s', 's2']);
    expect(store.importAccountId()).toBeNull();
    store.setImportAccount('s2');
    expect(store.importAccountId()).toBe('s2');
  });

  it('needs an account for the bank when there is none, and takes it once added', async () => {
    await start([seb], 's');
    store.startBankFile('OKQ8');
    expect(store.importAccountId()).toBeNull();
    expect(store.newBankAccount()).toBe('OKQ8');
    await store.addBankAccount();
    expect(store.importAccountId()).toBe('new');
  });

  it('refuses a second bank’s file until the first is cleared', async () => {
    await start([seb, okq8]);
    store.startBankFile('OKQ8');
    store.appendImportRows(['a']);
    TestBed.tick();
    expect(store.startBankFile('SEB')).toBe(false);
    expect(store.importBank()).toBe('OKQ8');
    store.clearImport();
    TestBed.tick();
    expect(store.importBank()).toBeNull();
    store.setImportAccount('o');
    expect(store.startBankFile('SEB')).toBe(true);
    expect(store.importAccountId()).toBe('s');
  });

  it('stays with the bank while the preview is open, and undoing an import restores it', async () => {
    await start([seb, okq8], 's');
    store.startBankFile('OKQ8');
    store.appendImportRows(['a']);
    await store.parseImport();
    store.importText.set('');
    TestBed.tick();
    expect(store.importBank()).toBe('OKQ8');
    store.setImportSelected([0], true);
    await store.commitImport();
    TestBed.tick();
    expect(committed[0][0].bankAccountId).toBe('o');
    expect(store.importBank()).toBeNull();
    store.setImportAccount('s');
    await store.undoFlash();
    TestBed.tick();
    expect(store.importBank()).toBe('OKQ8');
    expect(store.importAccountId()).toBe('o');
  });

  it('leaves the choice free for pasted text', async () => {
    await start([seb, okq8], 'o');
    store.importText.set('2026-12-01 ICA -1');
    store.setImportAccount('s');
    expect(store.importAccountId()).toBe('s');
  });
});

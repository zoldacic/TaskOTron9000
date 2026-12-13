import { TestBed } from '@angular/core/testing';
import { HttpClient, HttpParams } from '@angular/common/http';
import { of } from 'rxjs';
import { ApiService } from './api.service';

// The server splits the query on ";", so a rule text must be encoded in full to arrive whole.
describe('ApiService deleteTitleDefault', () => {
  it('encodes every special character in the rule text', () => {
    const del = vi.fn((_url: string, _opts: { params: HttpParams }) => of(undefined));
    TestBed.configureTestingModule({ providers: [{ provide: HttpClient, useValue: { delete: del } }] });
    TestBed.inject(ApiService).deleteTitleDefault('a;b/c+d e', -12.5).subscribe();
    expect(del.mock.calls[0][0]).toMatch(/\/api\/title-defaults$/);
    expect(del.mock.calls[0][1].params.toString()).toBe('match=a%3Bb%2Fc%2Bd%20e&amount=-12.50');
  });
});

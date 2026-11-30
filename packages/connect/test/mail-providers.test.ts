import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mailProviderFor } from '../src/index.js';

describe('mail provider suggestions', () => {
  it('knows the services the first pilot uses, and why each is read the way it is', () => {
    const rediff = mailProviderFor('accounts@rediffmail.com');
    assert.deepEqual([rediff.protocol, rediff.host, rediff.port, rediff.signIn], ['pop3', 'pop.rediffmail.com', 995, 'password']);
    assert.ok(rediff.notes.some((n) => /IMAP with imap\.rediffmailpro\.com/.test(n)));
    const hotmail = mailProviderFor('accounts@hotmail.com');
    assert.deepEqual([hotmail.protocol, hotmail.signIn], ['microsoft_graph', 'microsoft']);
    assert.ok(hotmail.notes.some((n) => /no longer accept a password/.test(n)));
    assert.equal(mailProviderFor('a@gmail.com').protocol, 'gmail_api');
  });

  it('works out a company domain from where its mail is delivered', () => {
    const ws = mailProviderFor('someone@company.example', ['aspmx.l.google.com.', 'alt1.aspmx.l.google.com']);
    assert.deepEqual([ws.provider, ws.protocol, ws.basis], ['Google Workspace', 'gmail_api', 'mail_records']);
    assert.equal(mailProviderFor('x@firm.example', ['firm-example.mail.protection.outlook.com']).provider, 'Microsoft 365');
    assert.equal(mailProviderFor('x@firm.example', ['mx.zoho.in']).host, 'imappro.zoho.in');
    const unknown = mailProviderFor('x@firm.example', ['mx.firm.example']);
    assert.deepEqual([unknown.basis, unknown.protocol, unknown.host], ['unknown', 'imap', 'imap.firm.example']);
  });
});

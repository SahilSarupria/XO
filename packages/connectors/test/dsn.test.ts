// C6: delivery status notifications as mail servers write them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDeliveryReport } from '../src/index.js';

const report = (recipients: string, original: string, originalType = 'message/rfc822') =>
  `From: MAILER-DAEMON@mx.example\r\nSubject: Delivery Status Notification (Failure)\r\nMIME-Version: 1.0\r\n` +
  `Content-Type: multipart/report; report-type="delivery-status";\r\n\tboundary="==b=="\r\n\r\n` +
  `--==b==\r\nContent-Type: text/plain; charset=us-ascii\r\n\r\nThis is the mail system.\r\n` +
  `--==b==\r\nContent-Type: message/delivery-status\r\n\r\nReporting-MTA: dns; mx.example\r\nArrival-Date: Mon, 1 Dec 2026 10:00:00 +0000\r\n\r\n${recipients}\r\n` +
  `--==b==\r\nContent-Type: ${originalType}\r\n\r\n${original}\r\n--==b==--\r\n`;

test('C6: an RFC 3464 bounce names its failed recipients, their status and the original Message-ID', () => {
  const r = parseDeliveryReport(
    report(
      'Final-Recipient: rfc822; asha@client.example\r\nOriginal-Recipient: rfc822;asha@client.example\r\nAction: failed\r\nStatus: 5.1.1\r\nDiagnostic-Code: smtp; 550 5.1.1 <asha@client.example>: Recipient address rejected\r\n\r\nFinal-Recipient: rfc822; ben@client.example\r\nAction: delivered\r\nStatus: 2.0.0',
      'From: desk@firm.example\r\nTo: asha@client.example, ben@client.example\r\nMessage-ID: <abc123@xo.firm.example>\r\nSubject: Your certificate\r\n\r\nbody',
    ),
  );
  assert.equal(r?.kind, 'bounce');
  assert.equal(r?.originalMessageId, '<abc123@xo.firm.example>');
  assert.deepEqual(
    r?.recipients.map((x) => [x.address, x.action, x.status]),
    [
      ['asha@client.example', 'failed', '5.1.1'],
      ['ben@client.example', 'delivered', '2.0.0'],
    ],
  );
});

test('C6: a delay is not a bounce; headers-only originals and the X-Failed-Recipients form are read; ordinary mail is not a report', () => {
  const delayed = parseDeliveryReport(
    report(
      'Final-Recipient: rfc822; asha@client.example\r\nAction: delayed\r\nStatus: 4.4.7',
      'Message-ID: <d1@x>\r\n',
      'text/rfc822-headers',
    ),
  );
  assert.equal(delayed?.kind, 'delay');
  assert.equal(delayed?.originalMessageId, '<d1@x>');
  const gmailStyle = parseDeliveryReport(
    'From: Mail Delivery Subsystem <mailer-daemon@googlemail.com>\r\nX-Failed-Recipients: nobody@client.example\r\nSubject: Delivery Status Notification (Failure)\r\nMessage-ID: <bounce-own-id@mail.gmail.com>\r\nContent-Type: text/plain\r\n\r\nAddress not found.\r\n\r\n----- Original message -----\r\nMessage-ID: <orig-9@xo.firm.example>\r\nSubject: Hello\r\n',
  );
  assert.equal(gmailStyle?.kind, 'bounce');
  assert.equal(gmailStyle?.originalMessageId, '<orig-9@xo.firm.example>', 'the quoted original, not the report’s own id');
  assert.equal(parseDeliveryReport('From: a@b.example\r\nSubject: hi\r\nContent-Type: text/plain\r\n\r\nhello'), undefined);
  assert.equal(
    parseDeliveryReport('Content-Type: multipart/report; report-type=disposition-notification; boundary=x\r\n\r\n--x--'),
    undefined,
    'a read receipt is not a delivery report',
  );
});

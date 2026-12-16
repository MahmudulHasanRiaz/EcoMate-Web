import {
  mintInboxSocketTicket,
  mintInboxVisitorToken,
  verifyInboxSocketTicket,
  verifyInboxVisitorToken,
} from '../inbox-ticket';

describe('inbox tickets', () => {
  it('round-trips admin and visitor socket tickets', () => {
    const admin = mintInboxSocketTicket({ actor: 'admin', userId: 'u1' });
    expect(verifyInboxSocketTicket(admin)?.userId).toBe('u1');
    const visitor = mintInboxSocketTicket({
      actor: 'visitor',
      conversationId: 'c1',
    });
    expect(verifyInboxSocketTicket(visitor)?.conversationId).toBe('c1');
  });

  it('rejects tampered and malformed tokens', () => {
    const token = mintInboxVisitorToken('c1', 'v1');
    expect(verifyInboxVisitorToken(token)?.visitorId).toBe('v1');
    const [body] = token.split('.');
    expect(verifyInboxVisitorToken(`${body}.AAAA`)).toBeNull();
    expect(verifyInboxVisitorToken('')).toBeNull();
    expect(verifyInboxSocketTicket('not-a-token')).toBeNull();
  });

  it('visitor token is not a socket ticket', () => {
    const token = mintInboxVisitorToken('c1', 'v1');
    expect(verifyInboxSocketTicket(token)).toBeNull();
  });
});

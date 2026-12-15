import {
  gatewayFeatureFor,
  isPipraPayConfigured,
  paymentOptionFeatureFor,
} from '../gateway-feature';

describe('gatewayFeatureFor', () => {
  it('maps piprapay to its license micro', () => {
    expect(gatewayFeatureFor({ code: 'piprapay', type: 'api' })).toBe('gateway_piprapay');
  });

  it('maps bkash_pgw to gateway_bkash, manual bkash to gateway_manual', () => {
    expect(gatewayFeatureFor({ code: 'bkash_pgw', type: 'api' })).toBe('gateway_bkash');
    expect(gatewayFeatureFor({ code: 'bkash', type: 'manual' })).toBe('gateway_manual');
  });

  it('maps cash/COD to gateway_cod', () => {
    expect(gatewayFeatureFor({ code: 'cash', type: 'cash' })).toBe('gateway_cod');
    expect(paymentOptionFeatureFor('CASH_ON_DELIVERY')).toBe('gateway_cod');
    expect(paymentOptionFeatureFor('FULL_PAYMENT')).toBeNull();
  });
});

describe('isPipraPayConfigured', () => {
  it('requires non-empty baseUrl + apiKey with http(s) URL', () => {
    expect(isPipraPayConfigured({ baseUrl: 'https://pay.example.com', apiKey: 'k' })).toBe(true);
    expect(isPipraPayConfigured({ baseUrl: '', apiKey: 'k' })).toBe(false);
    expect(isPipraPayConfigured({ baseUrl: 'https://pay.example.com', apiKey: ' ' })).toBe(false);
    expect(isPipraPayConfigured({ baseUrl: 'not-a-url', apiKey: 'k' })).toBe(false);
    expect(isPipraPayConfigured({ baseUrl: 'ftp://pay.example.com', apiKey: 'k' })).toBe(false);
    expect(isPipraPayConfigured(null)).toBe(false);
    expect(isPipraPayConfigured({})).toBe(false);
  });
});

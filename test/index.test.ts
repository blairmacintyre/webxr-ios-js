import { PROTOCOL_VERSIONS } from '../src/index';

describe('index', () => {
  it('speaks protocol v2', () => {
    expect(PROTOCOL_VERSIONS).toContain(2);
  });
});

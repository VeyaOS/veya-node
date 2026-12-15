import { VeyaClient } from '../client';
import { AccountInfo } from '../types';

export class AccountResource {
  constructor(private readonly client: VeyaClient) {}

  /**
   * Retrieve the authenticated merchant account, wallet readiness, and
   * browser-wallet receive-pool status.
   */
  async retrieve(): Promise<AccountInfo> {
    return this.client.get<AccountInfo>('/account');
  }
}

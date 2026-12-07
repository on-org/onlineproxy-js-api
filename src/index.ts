import { OnlineProxy } from './client'

export { OnlineProxy, DEFAULT_BASE_URL, VERSION } from './client'
export type { DownloadFn, Method, QueryValue, RequestFn, RequestOptions } from './client'
export { ClientApi } from './client-api'
export { SaleApi } from './sale'
export { OrdersApi } from './orders'
export { AccountApi } from './account'
export {
  ApiError,
  AuthError,
  BannedError,
  NotFoundError,
  OnlineProxyError,
  RateLimitError,
  TransportError,
  ValidationError,
} from './errors'
export type * from './types'
export { MockOnlineProxy } from './mock'
export type { MockOffer, MockOptions, MockOrder, MockRequest } from './mock'

export default OnlineProxy

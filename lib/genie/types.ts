import type { UIMessage } from 'ai'

export const GENIE_STATES = [
  'DISCOVERY',
  'CLARIFICATION',
  'CART_EDITING',
  'AWAITING_CONFIRMATION',
  'AWAITING_ADDITIONAL_APPROVAL',
  'ORDER_PLACED',
  'TRACKING',
] as const

export type GenieState = (typeof GENIE_STATES)[number]

export const MCP_TOOL_NAMES = [
  'search_restaurants',
  'get_menu',
  'view_cart',
  'add_to_cart',
  'preview_order',
  'place_order',
  'track_order',
  'cancel_order',
] as const

export type McpToolName = (typeof MCP_TOOL_NAMES)[number]

/** The only tools the web model can call. `place_order` is never exposed to it. */
export const MODEL_TOOL_NAMES = [
  'search_restaurants',
  'get_menu',
  'view_cart',
  'add_to_cart',
  'preview_order',
  'track_order',
  'cancel_order',
] as const

export type ModelToolName = (typeof MODEL_TOOL_NAMES)[number]

export const ORDER_ACTION_STATUSES = [
  'AWAITING_CONFIRMATION',
  'AWAITING_ADDITIONAL_APPROVAL',
  'PLACING',
  'PLACED',
  'INVALIDATED',
  'EXPIRED',
] as const

export type OrderActionStatus = (typeof ORDER_ACTION_STATUSES)[number]

export type DietaryPreference = 'veg' | 'jain' | 'eggetarian' | 'nonveg'

export type ConversationConstraints = {
  dietary: DietaryPreference | null
  extra_allergens: string[]
  budget_inr: number | null
  spice_max: number | null
  spice_min: number | null
  eta_minutes: number | null
  cuisine: string | null
  dish_query: string | null
}

export type GenieStateData = {
  constraints: ConversationConstraints
  pending_question: string | null
  last_action_id: string | null
  last_order_id: string | null
  last_turn_at: string | null
}

export type ProfileFacts = {
  dietary_preference: DietaryPreference | null
  allergens: string[]
  budget_inr: number | null
  city: string | null
}

export type SafetyCheck = {
  rule: string
  outcome: 'passed' | 'blocked' | 'noted'
  detail: string
}

export type ToolTraceData = {
  toolCallId: string
  toolName: string
  status: 'running' | 'succeeded' | 'failed'
  startedAt: string
  durationMs: number | null
  inputSummary: string
  resultSummary: string | null
  safetyChecks: SafetyCheck[]
  transport: 'mcp' | 'app'
  error: string | null
}

export type LiveCartSignal = {
  itemCount: number
  totalInr: number
  cartVersion: number
}

export type ActionRefreshSignal = {
  actionId: string
  status: OrderActionStatus
}

export type GenieMessageMetadata = {
  provider?: string
  modelId?: string
  status?: 'completed' | 'failed' | 'aborted'
  latencyMs?: number
  steps?: number
  usage?: {
    inputTokens?: number
    outputTokens?: number
    totalTokens?: number
    reasoningTokens?: number
  }
  error?: string | null
  createdAt?: string
  tracking?: boolean
}

export type TrackingUpdateData = {
  orderId: string
  orderNumber: string
  status: string
  statusLabel: string
  note: string | null
  occurredAt: string
  restaurantName: string | null
  etaMinutes: number
  estimatedDeliveryAt: string
  canCancel: boolean
  cancellationPolicy: string
  deliveryAddress: string | null
  items: Array<{ dish_name: string; quantity: number }>
}

export type GenieDataParts = {
  'tool-trace': ToolTraceData
  'cart-live': LiveCartSignal
  'action-state': ActionRefreshSignal
  'tracking-update': TrackingUpdateData
}

export type GenieUIMessage = UIMessage<GenieMessageMetadata, GenieDataParts>

export type OrderPreviewLine = {
  dish_id: string
  dish_name: string
  quantity: number
  unit_price_inr: number
  line_total_inr: number
  prep_minutes: number
}

export type OrderPreviewView = {
  restaurant: { id: string; name: string; city: string | null }
  delivery_address: string
  item_count: number
  eta_minutes: number
  estimated_delivery_at: string
  lines: OrderPreviewLine[]
  subtotal_inr: number
  delivery_fee_inr: number
  total_inr: number
}

export type OrderReceiptView = {
  order_id: string
  status: string
  restaurant: { id: string; name: string }
  total_inr: number
  eta_minutes: number
  created_at: string
  estimated_delivery_at: string
  delivery_address: string
  can_cancel: boolean
  cancellation_policy: string
}

export type OrderActionView = {
  id: string
  status: OrderActionStatus
  preview: OrderPreviewView
  requiresAdditionalApproval: boolean
  largeOrderThresholdInr: number
  expiresAt: string
  approvalExpiresAt: string | null
  invalidatedReason: string | null
  receipt: OrderReceiptView | null
  orderId: string | null
  placedAt: string | null
  createdAt: string
  updatedAt: string
}

export type RestaurantSummary = {
  id: string
  name: string
  city: string
  cuisine: string
  rating: number | null
  price_band: number | null
  open_hours: string | null
  is_open: boolean
}

export type DishSummary = {
  id: string
  name: string
  restaurant_id: string
  restaurant_name: string
  restaurant_city: string
  restaurant_cuisine: string
  price_inr: number
  price_paise?: number
  veg_type: string
  jain_friendly: boolean
  spice_level: number
  prep_minutes: number
  rating: number | null
  allergens: string[]
  allergens_complete: boolean
}

export type CartItemSummary = {
  dish_id: string
  dish_name: string
  quantity: number
  unit_price_inr: number
  unit_price_paise?: number
  line_total_inr: number
  line_total_paise?: number
  restaurant_id: string
  restaurant_name: string
  allergens: string[]
  allergens_complete: boolean
  veg_type: string
  jain_friendly: boolean
  spice_level: number
  prep_minutes: number
  is_available: boolean
  is_published: boolean
  restaurant_is_open: boolean
  restaurant_is_published: boolean
}

export type CartSummary = {
  ok: true
  cart_id: string | null
  cart_status: string
  cart_version: number
  item_count: number
  line_count: number
  items: CartItemSummary[]
  subtotal_paise: number
  subtotal_inr: number
  delivery_fee_paise: number
  total_paise: number
  total_inr: number
  restaurant_id: string | null
  restaurant_name: string | null
  mixed_restaurants: boolean
  budget_inr: number | null
  budget_paise: number | null
  delivery_address: string | null
  city: string | null
}

export type ErrorPayload = {
  ok: false
  code: string
  message: string
  detail?: string
  [key: string]: unknown
}

export type ConversationFilterSummary = {
  applied: string[]
  excluded: number
}

export type SearchRestaurantsOutput = {
  ok: true
  count: number
  city: string | null
  restaurants: RestaurantSummary[]
}

export type GetMenuOutput = {
  ok: true
  restaurant: { id: string; name: string; city: string; cuisine: string; is_open: boolean } | null
  count: number
  dishes: DishSummary[]
  filters: {
    dietary_preference: string | null
    allergens: string[]
    budget_inr: number | null
    city: string | null
  }
  conversation_filter?: ConversationFilterSummary
}

export type AddToCartOutput = {
  ok: true
  action: string
  dish_id: string
  quantity: number
  cart: CartSummary
}

export type OrderPreviewOutput = {
  ok: true
  preview_id: string
  expires_at: string
  expires_in_seconds: number
  requires_additional_approval: boolean
  large_order_threshold_inr: number
  large_order_threshold_paise: number
  order: OrderPreviewView & {
    subtotal_paise?: number
    delivery_fee_paise?: number
    total_paise?: number
  }
  next_step: string
}

export type TrackedOrderOutput = {
  ok: true
  order: {
    id: string
    status: string
    restaurant_id: string
    restaurant_name: string | null
    subtotal_inr: number
    delivery_fee_inr: number
    total_inr: number
    delivery_address: string | null
    eta_minutes: number
    created_at: string
    updated_at: string
    estimated_delivery_at: string
    can_cancel: boolean
    cancelled_at: string | null
    cancellation_policy: string
  }
  items: Array<{
    dish_id: string | null
    dish_name: string
    quantity: number
    unit_price_inr: number
    line_total_inr: number
  }>
  events: Array<{ status: string; note: string | null; created_at: string }>
  already_cancelled?: boolean
}

export type ToolOutput =
  | SearchRestaurantsOutput
  | GetMenuOutput
  | AddToCartOutput
  | OrderPreviewOutput
  | TrackedOrderOutput
  | CartSummary
  | ErrorPayload

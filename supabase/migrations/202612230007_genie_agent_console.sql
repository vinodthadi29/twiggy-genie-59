begin;

alter table public.conversations
  add column if not exists state text not null default 'DISCOVERY',
  add column if not exists state_data jsonb not null default '{}'::jsonb;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversations_state_check' AND conrelid = 'public.conversations'::regclass) THEN
    ALTER TABLE public.conversations ADD CONSTRAINT conversations_state_check
      CHECK (state IN ('DISCOVERY','CLARIFICATION','CART_EDITING','AWAITING_CONFIRMATION','AWAITING_ADDITIONAL_APPROVAL','ORDER_PLACED','TRACKING'));
  END IF;
END $$;

alter table public.messages
  add column if not exists ui_message_id text,
  add column if not exists parts jsonb not null default '[]'::jsonb,
  add column if not exists status text not null default 'completed',
  add column if not exists model text,
  add column if not exists usage jsonb;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'messages_status_check' AND conrelid = 'public.messages'::regclass) THEN
    ALTER TABLE public.messages ADD CONSTRAINT messages_status_check
      CHECK (status IN ('streaming','completed','failed','aborted'));
  END IF;
END $$;

create unique index if not exists messages_conversation_ui_message_idx on public.messages(conversation_id, ui_message_id);

alter table public.tool_call_logs
  add column if not exists tool_call_id text,
  add column if not exists message_ui_id text,
  add column if not exists input_summary text,
  add column if not exists result_summary text,
  add column if not exists safety_checks jsonb not null default '[]'::jsonb,
  add column if not exists transport text not null default 'mcp';

create unique index if not exists tool_call_logs_tool_call_id_idx on public.tool_call_logs(tool_call_id);

create table if not exists public.genie_order_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  status text not null default 'AWAITING_CONFIRMATION',
  confirmation_sealed text not null,
  confirmation_expires_at timestamptz not null,
  cart_fingerprint text not null,
  total_paise bigint not null check (total_paise >= 0),
  total_inr integer not null check (total_inr >= 0),
  large_order_required boolean not null default false,
  large_order_threshold_inr integer not null default 2000,
  approval_sealed text,
  approval_expires_at timestamptz,
  preview jsonb not null default '{}'::jsonb,
  receipt jsonb,
  order_id uuid references public.orders(id) on delete set null,
  placed_at timestamptz,
  invalidated_at timestamptz,
  invalidated_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'genie_order_actions_status_check' AND conrelid = 'public.genie_order_actions'::regclass) THEN
    ALTER TABLE public.genie_order_actions ADD CONSTRAINT genie_order_actions_status_check
      CHECK (status IN ('AWAITING_CONFIRMATION','AWAITING_ADDITIONAL_APPROVAL','PLACING','PLACED','INVALIDATED','EXPIRED'));
  END IF;
END $$;

create index if not exists genie_order_actions_user_idx on public.genie_order_actions(user_id, created_at desc);
create index if not exists genie_order_actions_conversation_idx on public.genie_order_actions(conversation_id, created_at desc);
create index if not exists genie_order_actions_pending_idx on public.genie_order_actions(conversation_id)
  where status in ('AWAITING_CONFIRMATION','AWAITING_ADDITIONAL_APPROVAL','PLACING');

alter table public.genie_order_actions enable row level security;
revoke all on public.genie_order_actions from public, anon, authenticated;
grant all on public.genie_order_actions to service_role;

commit;

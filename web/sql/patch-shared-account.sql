-- 共用帳戶：一個銀行帳戶裡同時有我的錢與共用人（如媽媽）的錢（可重跑）
--
-- 帳戶餘額 = 銀行實際餘額（全額）
-- 共用人份額 = accounts.shared_initial + shared_owner_effects
-- 我的餘額 = 帳戶餘額 − 共用人份額；總資產、月度快照、績效只算我的部分

-- 1. 帳戶：共用人名稱與共用人的期初份額
alter table accounts add column if not exists shared_with text;
alter table accounts add column if not exists shared_initial numeric(18, 2) not null default 0;

-- 2. 資金流：這筆錢屬於共用人（如媽媽的申購扣款、配息、賣股款）
alter table cash_flows add column if not exists for_shared_owner boolean not null default false;

-- 3. 記帳轉帳：轉出端從共用人的份額扣（如媽媽從共同戶轉零用錢給我）
alter table ledger_transactions add column if not exists from_shared_owner boolean not null default false;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ledger_tx_from_shared_owner_transfer') then
    alter table ledger_transactions
      add constraint ledger_tx_from_shared_owner_transfer
      check (not from_shared_owner or direction = 'transfer');
  end if;
end $$;

-- 4. 共用人份額的異動（正數＝共用人的錢變多）
--    轉入我的個人帳戶時，只扣轉出端的共用人份額；轉入端算我的資產（如媽媽轉零用錢給我）
create or replace view shared_owner_effects as
select to_account_id as account_id, flow_date as effect_date, amount as net
from cash_flows
where for_shared_owner and flow_type = 'deposit' and to_account_id is not null
union all
select cf.to_account_id, cf.flow_date, cf.amount
from cash_flows cf
join accounts a on a.id = cf.to_account_id
where cf.for_shared_owner
  and cf.flow_type = 'transfer'
  and cf.to_account_id is not null
  and a.shared_with is not null
union all
select from_account_id, flow_date, -amount
from cash_flows
where for_shared_owner and flow_type in ('withdrawal', 'transfer') and from_account_id is not null
union all
select account_id, transaction_date, -amount
from ledger_transactions
where from_shared_owner and account_id is not null;

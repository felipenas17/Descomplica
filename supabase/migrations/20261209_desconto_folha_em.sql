-- Desconto na folha: aula ja paga em periodo anterior que a professora nao vai repor.
-- A coluna guarda a data (dentro do periodo da folha) em que o desconto entra. Nula = sem desconto.
alter table public.schedules add column if not exists desconto_folha_em date;

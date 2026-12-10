-- Horas parciais em aula com professora liberada (ex.: 0.5 = 30min de espera pelo aluno que faltou sem aviso).
-- Nulo = sem pagamento parcial.
alter table public.schedules add column if not exists horas_pagas numeric(4,2);

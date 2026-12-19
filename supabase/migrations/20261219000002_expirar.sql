-- A cada 10 minutos devolve ao estoque os pedidos não pagos há mais de 2 horas.
create extension if not exists pg_cron;
select cron.schedule('expirar-pedidos', '*/10 * * * *', 'select public.expirar_pedidos()');

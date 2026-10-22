-- IP アドレスの DNS 名は DNS レコード(A / AAAA)に一本化する。消す前に、まだレコードに無い名前を移す
-- 名前の最初のラベルを除いた残りをゾーンにする(ドットが無い名前はそれ自体をゾーンにして @ で登録)
insert into dns_zones (name)
select distinct case when dns_name like '%.%' then regexp_replace(dns_name, '^[^.]+\.', '') else dns_name end
from ip_addresses where dns_name <> ''
on conflict (name) do nothing;
insert into dns_records (zone_id, name, type, ip_address_id)
select z.id, case when i.dns_name like '%.%' then split_part(i.dns_name, '.', 1) else '@' end,
       case family(i.address) when 4 then 'A' else 'AAAA' end, i.id
from ip_addresses i
join dns_zones z on z.name = case when i.dns_name like '%.%' then regexp_replace(i.dns_name, '^[^.]+\.', '') else i.dns_name end
where i.dns_name <> ''
  and not exists (select 1 from dns_records r join dns_zones rz on rz.id = r.zone_id
                  where r.ip_address_id = i.id and (case when r.name = '@' then rz.name else r.name || '.' || rz.name end) = i.dns_name);
alter table ip_addresses drop column dns_name;

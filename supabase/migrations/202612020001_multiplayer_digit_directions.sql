-- Digit contracts are not only Over/Under. Reserving an even, odd, matches or
-- differs contract failed the old direction check, which the trading route
-- reported as "account has an open or uncertain contract".
alter table multiplayer_private.contracts drop constraint if exists contracts_direction_check;
alter table multiplayer_private.contracts
  add constraint contracts_direction_check
  check (direction in ('', 'over', 'under', 'even', 'odd', 'matches', 'differs'));

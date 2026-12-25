#!/bin/bash
# Only mounted by the isolated single-env recovery entrypoint, on a NEW volume.
(
set -eu
MYSQL_PWD="${MYSQL_ROOT_PASSWORD:?Missing MySQL root password}" \
    timeout 30s mysql --no-defaults --protocol=socket --host=localhost \
    --socket="${SOCKET:-/var/run/mysqld/mysqld.sock}" -uroot --connect-timeout=5 <<'SQL'
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, DROP, INDEX, REFERENCES ON prlrestore.* TO 'prl_migration'@'%';
GRANT ALL PRIVILEGES ON prlrestore.* TO 'prl_backup'@'%';
SQL
)

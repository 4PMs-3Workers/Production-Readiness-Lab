#!/bin/bash
# Same reviewed privilege set, applied only to the fixed isolated restore schema.
set -euo pipefail
export MYSQL_PWD="${MYSQL_ROOT_PASSWORD:?Missing MySQL root password}"
sed 's/ON prl\./ON prlrestore./g' /opt/prl/grants.sql | \
    timeout 30s mysql --no-defaults --protocol=socket --host=localhost \
    --socket=/var/run/mysqld/mysqld.sock -uroot --connect-timeout=5

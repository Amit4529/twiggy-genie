\getenv app_password TWIGGY_APP_PASSWORD
\getenv test_password TWIGGY_TEST_PASSWORD
CREATE ROLE twiggy LOGIN PASSWORD :'app_password';
CREATE ROLE twiggy_test LOGIN PASSWORD :'test_password';
CREATE DATABASE twiggy OWNER twiggy;
CREATE DATABASE twiggy_test OWNER twiggy_test;
REVOKE CONNECT ON DATABASE twiggy FROM PUBLIC;
REVOKE CONNECT ON DATABASE twiggy_test FROM PUBLIC;

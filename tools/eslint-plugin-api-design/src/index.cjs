"use strict";

const { getCallsOneQuery, commandNotQuery } = require("./endpoints.cjs");

module.exports = {
  rules: {
    "sql-tables": require("./sql-tables.cjs"),
    "no-writes": require("./no-writes.cjs"),
    "no-paged-repository": require("./no-paged-repository.cjs"),
    "get-calls-one-query": getCallsOneQuery,
    "command-not-query": commandNotQuery,
    "rethrow-redirect": require("./rethrow-redirect.cjs"),
    "describe-logged-error": require("./describe-logged-error.cjs"),
    "translate-db-errors": require("./translate-db-errors.cjs"),
    "write-in-unit-of-work": require("./write-in-unit-of-work.cjs"),
  },
};

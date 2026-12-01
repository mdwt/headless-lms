"use strict";

module.exports = {
  rules: {
    "sql-tables": require("./sql-tables.cjs"),
    "no-writes": require("./no-writes.cjs"),
    "no-paged-repository": require("./no-paged-repository.cjs"),
  },
};

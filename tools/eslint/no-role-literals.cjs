"use strict";

const ROLE_NAME = "/^(role|roleKey|roleName)$/";
const ROLE_LITERAL_MESSAGE =
  "decide with a permission check, never by comparing a role's name or key";

const NO_ROLE_LITERALS = [
  "error",
  ...["left", "right"].flatMap((side) => {
    const other = side === "left" ? "right" : "left";
    return [
      {
        selector: `BinaryExpression[operator=/^[!=]==?$/][${side}.type='Identifier'][${side}.name=${ROLE_NAME}][${other}.type='Literal'][${other}.raw=/^['\"]/]`,
        message: ROLE_LITERAL_MESSAGE,
      },
      {
        selector: `BinaryExpression[operator=/^[!=]==?$/][${side}.type='MemberExpression'][${side}.property.name=${ROLE_NAME}][${other}.type='Literal'][${other}.raw=/^['\"]/]`,
        message: ROLE_LITERAL_MESSAGE,
      },
    ];
  }),
  {
    selector: `SwitchStatement[discriminant.property.name=${ROLE_NAME}]`,
    message: ROLE_LITERAL_MESSAGE,
  },
  {
    selector: `SwitchStatement[discriminant.name=${ROLE_NAME}]`,
    message: ROLE_LITERAL_MESSAGE,
  },
];

module.exports = { NO_ROLE_LITERALS };

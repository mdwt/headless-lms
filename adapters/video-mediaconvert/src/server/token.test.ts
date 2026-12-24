import { expect, it } from "vitest";
import { signToken } from "./token.js";

it("signs AWS's own published example of a CloudFront function token", () => {
  const payload = {
    sub: "1234567890",
    name: "John Doe",
    iat: 1516239022,
    nbf: 1516239022,
    exp: 1716239022,
  };
  expect(signToken(payload, "LzdWGpAToQ1DqYuzHxE6YOqi7G3X2yvNBot9mCXfx5k")).toBe(
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyLCJuYmYiOjE1MTYyMzkwMjIsImV4cCI6MTcxNjIzOTAyMn0.jyu6HjS95wU8iSofQ8nBlmPjFYODxn4PQAdFM-Cv8JY",
  );
});

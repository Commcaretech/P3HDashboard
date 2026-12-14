// Only the staged-backend test passes this preload to the bundled Node executable.
// Redirect the fictional DNS name at the TCP layer and keep real TLS/SNI checking.
const { Socket } = require("node:net");
const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (
    options?.host === "catalogue.example.test" &&
    Number(options.port) === 443
  ) {
    options.host = "127.0.0.1";
    options.port = Number(process.env.P3H_TEST_BROKER_PORT);
  }
  return connect.apply(this, args);
};

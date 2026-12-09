function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function json(res, status, data) {
  return res.status(status).json(data);
}

module.exports = { asyncHandler, json };

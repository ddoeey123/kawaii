// Functions a work may call without writing them (Entry has no block for these). Only the ones a work calls are put in it.
// A value function computes into a local: one that returns an expression straight away lags a frame.
// `nodelay` ends every loop, so a call finishes within the tick.
export const STDLIB = {
    min: `def min(a, b)
  local r = 0
  ^r = :a
  if :b < ^r
    ^r = :b
  return ^r`,
    max: `def max(a, b)
  local r = 0
  ^r = :a
  if :b > ^r
    ^r = :b
  return ^r`,
    clamp: `def clamp(v, lo, hi)
  local r = 0
  ^r = :v
  if ^r < :lo
    ^r = :lo
  if ^r > :hi
    ^r = :hi
  return ^r`,
    sign: `def sign(v)
  local r = 0
  if :v > 0
    ^r = 1
  if :v < 0
    ^r = 0 - 1
  return ^r`,
    lerp: `def lerp(a, b, t)
  local r = 0
  ^r = :a + (:b - :a) * :t
  return ^r`,
    dist: `def dist(x1, y1, x2, y2)
  local r = 0
  ^r = sqrt((:x2 - :x1) ** 2 + (:y2 - :y1) ** 2)
  return ^r`,
    atan2: `def atan2(dy, dx)
  local r = 0
  if :dx > 0
    ^r = atan(:dy / :dx)
  elif :dx < 0
    ^r = atan(:dy / :dx) + 180
    if :dy < 0
      ^r = ^r - 360
  elif :dy > 0
    ^r = 90
  elif :dy < 0
    ^r = 0 - 90
  return ^r`,
    pow: `def pow(a, n)
  local r = 1
  repeat abs(:n)
    ^r = ^r * :a
    nodelay
  if :n < 0
    ^r = 1 / ^r
  return ^r`,
    root: `def root(v, n)
  local r = 0
  if :v > 0
    ^r = 1
    while &pow(^r, :n) < :v
      ^r = ^r * 2
      nodelay
    repeat 40
      ^r = ((:n - 1) * ^r + :v / &pow(^r, :n - 1)) / :n
      nodelay
    ^r = round(^r * 10000000000) / 10000000000
  return ^r`,
    gcd: `def gcd(a, b)
  local p = 0
  local q = 0
  local t = 0
  ^p = abs(:a)
  ^q = abs(:b)
  while ^q > 0
    ^t = ^p % ^q
    ^p = ^q
    ^q = ^t
    nodelay
  return ^p`,
    lcm: `def lcm(a, b)
  local r = 0
  if :a != 0 and :b != 0
    ^r = abs(:a * :b) / &gcd(:a, :b)
  return ^r`,
    is_prime: `def is_prime(n)
  local r = 1
  local d = 2
  if :n < 2
    ^r = 0
  while ^d * ^d <= :n and ^r == 1
    if :n % ^d == 0
      ^r = 0
    ^d += 1
    nodelay
  return ^r`,
    comma: `def comma(n)
  local r = 0
  local v = 0
  ^v = floor(abs(:n))
  if ^v < 1000
    ^r = ^v
  else
    ^r = substr(1000 + ^v % 1000, 2, 4)
    ^v = floor(^v / 1000)
    while ^v >= 1000
      ^r = join(substr(1000 + ^v % 1000, 2, 4), ",", ^r)
      ^v = floor(^v / 1000)
      nodelay
    ^r = join(^v, ",", ^r)
  if :n <= 0 - 1
    ^r = join("-", ^r)
  return ^r`,
    time_text: `def time_text(sec, digits)
  local r = 0
  local u = 1
  local t = 0
  local h = 0
  local m = 0
  local s = 0
  repeat :digits
    ^u = ^u * 10
    nodelay
  if :sec > 0
    ^t = floor(:sec * ^u)
  ^s = floor(^t / ^u)
  ^h = floor(^s / 3600)
  ^m = floor(^s / 60) % 60
  ^s = ^s % 60
  if ^h > 0
    ^r = join(^h, ":", floor(^m / 10), ^m % 10, ":")
  else
    ^r = join(^m, ":")
  ^r = join(^r, floor(^s / 10), ^s % 10)
  if :digits > 0
    ^r = join(^r, ".", substr(^u + ^t % ^u, 2, :digits + 1))
  return ^r`,
};

/** functions one of them calls */
export const NEEDS = { root: ['pow'], lcm: ['gcd'] };

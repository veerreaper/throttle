local t=redis.call('TIME')
local now=tonumber(t[1])*1000+math.floor(tonumber(t[2])/1000)
local k=KEYS[1]
local mode=ARGV[1]
local cap=tonumber(ARGV[2])
local period=tonumber(ARGV[3])
local allow=0
local left=0
local wait=period
if mode=='log' then
 redis.call('ZREMRANGEBYSCORE',k,'-inf',now-period)
 local count=redis.call('ZCARD',k)
 if count<cap then
  redis.call('ZADD',k,now,ARGV[4])
  count=count+1
  allow=1
 end
 left=cap-count
 wait=tonumber(redis.call('ZRANGE',k,0,0,'WITHSCORES')[2])+period-now
else
 local state=redis.call('HMGET',k,'at','used','prev')
 local at=tonumber(state[1]) or now
 now=math.max(now,at)
 local used=tonumber(state[2]) or 0
 local prev=tonumber(state[3]) or 0
 if mode=='fixed' or mode=='counter' then
  local diff=math.floor(now/period)-math.floor(at/period)
  if diff>0 then
   prev=diff==1 and used or 0
   used=0
  end
  wait=period-now%period
  local weight=mode=='counter' and prev*wait/period or 0
  if used+weight+1<=cap then
   used=used+1
   allow=1
  end
  left=cap-used-weight
  if mode=='counter' and used==cap then wait=wait+math.ceil(period/cap) end
 else
  used=math.max(0,used-(now-at)*cap/period)
  if used+1<=cap then
   used=used+1
   allow=1
  end
  left=cap-used
  wait=math.ceil((1-left)*period/cap)
 end
 redis.call('HSET',k,'at',now,'used',used,'prev',prev)
end
redis.call('PEXPIRE',k,period*2)
return {allow,math.max(0,math.floor(left)),math.max(1,wait)}

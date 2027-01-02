export const budgetNotice="This request would exceed your monthly AI allowance.";

export class MonthlyAiLimitError extends Error {
  constructor(){
    super(budgetNotice+" See Account Settings for usage and the reset date.");
    this.name="MonthlyAiLimitError";
  }
}

const usd=new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"});
const resetDate=new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",timeZone:"UTC"});

// Keep arithmetic in integer millionths. Never round up the available balance.
function money(micros){
  if(micros>0&&micros<10000)return "under $0.01";
  return usd.format(Math.floor(micros/10000)/100);
}

export function allowanceSummary(data){
  const {limit_micros:limit,used_micros:used,reserved_micros:reserved,resets_at:reset}=data||{};
  if(![limit,used,reserved].every(n=>Number.isSafeInteger(n)&&n>=0)||!Number.isFinite(Date.parse(reset)))return null;
  const left=Math.max(0,limit-used-reserved);
  return {
    remaining:money(left),limit:money(limit),used:money(used),pending:reserved?money(reserved):null,
    paused:left===0,renewal:resetDate.format(new Date(reset)),fraction:limit?Math.min(1,(used+reserved)/limit):1
  };
}

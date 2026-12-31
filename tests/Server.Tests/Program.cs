using TaskManagement.Api.Features.Tasks;
using TaskManagement.Api.Features.Auth;
using TaskManagement.Api.Features.Reports;

var passed=0;
void Check(bool value,string label){if(!value)throw new Exception("FAIL: "+label);Console.WriteLine("PASS: "+label);passed++;}
void Fails(Action action,int status,string label){try{action();throw new Exception("Missing rejection: "+label);}catch(ApiFailure e){Check(e.Status==status,label);}}
Check(TaskRules.CanTransition(TaskPhase.Active,TaskPhase.Review,false),"employee submits review");
Check(!TaskRules.CanTransition(TaskPhase.Review,TaskPhase.Closed,false),"employee cannot close");
Check(!TaskRules.CanTransition(TaskPhase.Draft,TaskPhase.Closed,true),"cannot skip workflow");
Check(TaskRules.CanTransition(TaskPhase.Closed,TaskPhase.Active,true),"owner can reopen");
Check(!TaskRules.CanTransition(TaskPhase.Cancelled,TaskPhase.Active,true),"cancelled cannot silently reopen");
Fails(()=>TaskRules.Decode("not base64!"),400,"reject malformed ciphertext");
Fails(()=>TaskRules.Decode(Convert.ToBase64String(new byte[1025]),1024),413,"encoded size bounded");
Fails(()=>TaskRules.Decode(""),400,"reject empty ciphertext");
Check(TaskRules.Decode("AQID").SequenceEqual(new byte[]{1,2,3}),"opaque payload decode only");
Fails(()=>AttachmentEndpoints.ValidateEnvelope(new byte[35]),400,"reject non-versioned attachment");
Fails(()=>AttachmentEndpoints.ValidateEnvelope(new byte[TaskRules.MaxAttachmentBytes+1]),413,"reject encrypted attachment above25MiB");
// RFC 6238 SHA-1, 6-digit suffix of the 8-digit vector at t=59.
var seed="GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
Check(Totp.Match(seed,"287082",DateTimeOffset.FromUnixTimeSeconds(59))==1,"RFC6238 TOTP vector");
Check(Totp.Match(seed,"000000",DateTimeOffset.FromUnixTimeSeconds(59))==-1,"invalid MFA rejected");
var week=ReportPeriods.Bounds("weekly",DateTimeOffset.Parse("2026-12-31T12:00:00Z"));
Check(week.Start==DateTimeOffset.Parse("2026-12-27T21:00:00Z")&&week.End==DateTimeOffset.Parse("2027-01-03T21:00:00Z"),"Damascus week begins Monday UTC boundaries");
Fails(()=>Totp.Decode("INVALID"),400,"invalid enrollment seed rejected");
Console.WriteLine($"{passed} tests passed.");

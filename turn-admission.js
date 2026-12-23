// Passage through a pathway is not evidence that the caller answered.
// Local conservative checks gate deterministic sales transitions. No new
// facts or appointment state are collected on a clarification.
const words=t=>t.match(/[\p{L}\p{N}]+/gu)||[];
const vehicle=/\b(?:vehicle|car|truck|suv|van|minivan|pickup|auto|hybrid|sedan|coupe|convertible|wagon|ev|jeep|toyota|tesla|ford|chrysler|ram|dodge|honda|civic|corolla|pacifica|fusion|charger|bronco|wrangler|lexus|cadillac|chevy|chevrolet|hyundai|gmc|subaru|mazda|buick|kia|bmw|nissan|audi|mercedes|mitsubishi|camry|mustang|prius|tacoma|cherokee|rav4|porsche|volvo|volkswagen|vw|outback|accord|silverado|bentley|jaguar|peugeot|renault|fiat|skoda|seat|mini|genesis|acura|infiniti|lincoln|rivian|polestar|range rover|land rover)\b/i;
const needs=/\b(?:price|cost|budget|money|afford|expense|expensiv\w*|cheap\w*|payment|finance|rate|loan|deal|trade|mileage|gas|fuel|electric|battery|range|reliab\w*|breakdown|repair\w*|maintenan\w*|warranty|space|room|cargo|trunk|seats?|legroom|headroom|doors?|comfort|quiet|noise|ride|handling|speed|acceleration|power|performance|safety|brake\w*|towing|wheel|tires?|snow|winter|heat|air conditioning|stereo|bluetooth|carplay|navigation|tech|color|colour|size|height|floor|ramp|entry|access\w*|knees?|dogs?|pets?|children|kids|family|sister|brother|partner|wife|husband|commut\w*|drive|driving|travel|work|job|school|weekend|trip|camping|parking|garage|used|new|lease|buy|bought|looking|shopping|search|wait\w*|timing|schedule|busy|moving|months?|years?|saving|options?|fit|find|found|choose|compare|test drive|not ready|red|blue|green|black|white|silver|faster|slower|colour)\b/i;
const affect=/\b(?:love|like|happy|satisfied|great|good|fine|okay|well|nice|perfect|excellent|terrible|awful|hate|bad|worse|better|frustrat\w*|disappoint\w*|problem|issue|annoy\w*|enjoy|comfortable|hard|easier|difficult)\b/i;
const assent=/^(?:(?:yes|yeah|yep|sure|fine|okay|ok|all right|alright|of course|absolutely|go ahead|that's right|exactly|correct|true|sounds good|i agree|please do|no problem|not a bad time|i have time|i can talk|it'?s fine|hello|hi)[,.! ]*)+$/i;
const uncertain=/^(?:(?:well|um|uh|hmm|honestly|probably|maybe|i think|i guess)[, .]*)*(?:i (?:don'?t|do not) know|not sure|no idea|i am uncertain|i'm uncertain|maybe|probably|i guess|i think so|i don't really know|i'm not sure|i am not sure|nothing|whatever|dunno|i guess not)[,.! ]*$/i;
const offTopicSex=/\b(?:penis|dick|cock|vagina|pussy|boobs?|tits?|masturbat\w*|sex(?:ual\w*)?|blowjob)\b/i;
const offTopic=/\b(?:banana|pineapple|unicorn|spaceship|alien|toaster|microwave|weather forecast|lottery|football score|stock market|pizza recipe|capital of|sing me a song|tell me a joke)\b/i;
const next=/\b(?:visit|come in|stop by|appointment|look at|see (?:it|one|them|options)|see what|compare|test drive|take a look|call me|send (?:me )?(?:details|info|pictures)|information|tomorrow|today|weekend|monday|tuesday|wednesday|thursday|friday|saturday|sunday|noon|morning|afternoon|evening|first|second|later|buy|purchase|think about|that works|would help)\b/i;
const openReply=/\b(?:go ahead|not a bad time|can talk|have (?:some |a few )?time|good time|what(?:'s| is) up|how can i help|what do you need|what are you calling about|not busy|i'?m free|i am free|i'?m listening)\b/i;
const positive=t=>/\b(?:yes|yeah|yep|sure|fine|okay|ok|that works|sounds good|absolutely|go ahead|please do)\b/i.test(t);
const reflection=new Set([3,6,10,37,45,47,52,57]);
const goals=new Set([0,1,2,3,4,5,6,7,8,9,10,11,12,35,36,37,38,39,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61]);
const appointments=new Set([12,39,51,56,61]);
export function admission(source,t,{topics=[],lastEmily='',selected}={}){
 if(!goals.has(source))return null;
 const tokens=words(t.replace(/\b(very|really|so|extremely|quite)(?:\s+\1){1,}\b/gi,'$1')),distinct=new Set(tokens);
 const evidence=vehicle.test(t)||needs.test(t);
 // Explicit sexual tangents are not vehicle answers, even if they contain
 // words such as "need" or "big". Ordinary profanity alone is not a tangent.
 if(offTopicSex.test(t)&&!vehicle.test(t))return 'off-topic';
 if(offTopic.test(t)&&!evidence)return 'off-topic';
 if(/\b(?:bad time|not a good time|can'?t (?:talk|speak)|cannot talk|call (?:me )?(?:back|later)|i(?:'m| am) busy|have to go|gotta go)\b/i.test(t)
    &&!/\b(?:not a bad time|not busy|can talk|good time)\b/i.test(t))return null;
 if(uncertain.test(t))return 'uncertain';
 if(tokens.length>=4&&distinct.size<=Math.ceil(tokens.length/3)||
    /\b(\w{2,})\s+\1\s+\1\b/i.test(t.replace(/\b(very|really|so|extremely|quite)(?:\s+\1){1,}\b/gi,'$1'))||
    tokens.length>3&&tokens.filter(w=>w.length===1&&!['i','a'].includes(w)).length>=2&&!vehicle.test(t))return 'unclear';
 if(/\b(?:how can i help you|what can i do for you|how may i help(?: you)?)\b/i.test(t))return 'role-question';
 if(source===0&&selected?.node?.index===43&&!assent.test(t)&&!openReply.test(t)&&!positive(t)&&!/^no[.! ]*$/i.test(t))return 'unclear';
 if(source===43&&selected?.node?.index===6&&!/\b(?:still|not yet|not bought|didn'?t|haven'?t|have not|never|no (?:car|vehicle)|searching|looking|shopping|comparing|fell through|quote)\b/i.test(t)&&!/^no[.! ]*$/i.test(t))return 'uncertain';
 if(selected?.key==='0'||selected?.node?.index===source)return null;
 if(appointments.has(source)&&!next.test(t)&&!/(?:\b(?:at|around) \d|\b\d{1,2}(?::\d\d)? ?(?:am|pm)\b)/i.test(t))return 'appointment-unclear';
 // For an open discovery question, an acknowledgement is not an answer.
 if(assent.test(t)&&[1,2,4,7,8,9,11,36,46,48,53,58].includes(source))return 'uncertain';
 if(source===1&&!vehicle.test(t)&&!/(?:^|\b)(?:a |an |the )?[\p{L}]{3,}(?:[- ]\d[\p{L}\p{N}-]*)?$/u.test(t)&&!evidence)return 'unclear';
 if(source===2&&!evidence&&!affect.test(t)&&!/^no[.! ]*$/i.test(t))return 'unclear';
 if([4,7,8,36,48,53,58].includes(source)&&!evidence&&!affect.test(t))return 'unclear';
 if([9,11,38,49,54,59].includes(source)&&!next.test(t)&&!evidence&&!affect.test(t)&&!assent.test(t))return 'unclear';
 if(reflection.has(source)&&!assent.test(t)&&!evidence&&!affect.test(t)&&!next.test(t))return 'unclear';
 return null;
}

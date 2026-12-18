# Full transcript: Recursive Multi-Agent Planning

Verbatim Wispr Flow transcript, 18 December 2026, 12:39–13:15 CET. Speech recognition errors are left as recorded (for example "Skydive" and "maze"). Speaker labels are Wispr's and shift during the session. Two one-time codes read aloud are replaced with `[code redacted]`; nothing else is changed.

---

**Felix:** Okay, so my idea would be that we build a recursive planning agent that takes in a high-level plan.

**Felix:** For example, we prompt it: "Build me a rocket, you know, with the space exercise theme," and then it creates a high-level plan, and then it just continuously spawns sub-agents until there's a plan that can be fulfilled in a single session. And, yeah, so— and to get this working properly, of course we have to build some other agent infrastructure, like, um, some graders for each step.

**Felix:** Is this, like, consistent or some— then when the sub-tasks are fulfilled, we need some agent to consolidate everything into a coherent thing, reviewing agents, and yeah, that's like the high-level idea. And to build this, I would say we use, first of all, maybe we can hook up the maze thing into the project so you can call the planning agent and ask him, like, how— how's the process going?

**Felix:** Like, is there anything, like, some issues or anything? And then we build— so because the grading scheme is here, it's 30% agent capability, yeah, you can read it, um, Grok build.

**Felix:** There is a Grok build SDK I just found out, um, that we can use, and I think that would be our base agent thing, I guess.

**Speaker 2:** Okay.

**Felix:** And yeah, I haven't looked into it, but what do you think of this idea in general?

**Speaker 2:** I think it's a cool idea. Um, question is, where do we start? Should we conceptualize, like, a planning pipeline?

**Felix:** Yes. I would conceptualize the workflow first, um, and then go from there. Do you have any input?

**Speaker 3:** I— I also like the idea, but I don't have any input for now.

**Felix:** Okay. So maybe let's pull up Tier 2. Have you seen, um, this guide?

**Felix:** I think. It's so sad that it's not available in Europe, but I think that would be so helpful right now.

**Speaker 3:** I think— I think it'll be, like, available, like, 2 weeks, I guess.

**Felix:** Yeah, hopefully.

**Speaker 3:** Oh, but you don't have— we don't have a VPN? Like, we can use a VPN?

**Felix:** I don't have a US VPN.

**Speaker 3:** Okay.

**Felix:** Like, I don't know, maybe we could figure it out.

**Speaker 3:** Let me check if I have one.

**Felix:** What the hell, this Wi-Fi is so slow.

**Speaker 2:** Firefox has a built-in VPN.

**Felix:** To the US?

**Speaker 2:** Let's see.

**Felix:** But we need it on the computer.

**Speaker 2:** Yeah, that's true.

**Speaker 2:** Yeah, no, then forget it.

**Felix:** Forget it.

**Speaker 2:** Maybe there's some open-source VPN, like vibe coded or something.

**Felix:** Hmm.

**Felix:** I mean, at least the whisper is working. That's good.

**Felix:** What the hell is going on?

**Speaker 2:** Do we have any credits that we can work with?

**Felix:** Yes. We have only $30 in credits.

**Speaker 2:** For what?

**Felix:** For, like, the normal Grok.

**Speaker 2:** Okay.

**Felix:** Grok and, uh, Grok bot.

**Speaker 3:** Only 30 euros?

**Felix:** Yeah, like, it's not that much.

**Speaker 2:** Per team or per person?

**Felix:** Per person.

**Speaker 3:** Oh, per person.

**Felix:** So.

**Speaker 2:** Okay, forget it.

**Felix:** Input prompt.

**Felix:** Well, let's say.

**Speaker 3:** I think— I think I got a VPN for the United States.

**Felix:** Really?

**Speaker 3:** But you have, like, to download the Norton, Norton VPN.

**Felix:** Okay. We can try.

**Speaker 3:** We can try.

**Felix:** Nord? Nord VPN?

**Speaker 3:** Uh, Norton?

**Felix:** What's that, Nor- Norton?

**Speaker 3:** Yeah, N-O.

**Felix:** Norton?

**Speaker 3:** N-O-R-T-O-N.

**Speaker 2:** Yeah, yeah, like the— like the antivirus, right?

**Speaker 3:** No, no, no, not this one. Just—

**Felix:** Hold on. Norton?

**Speaker 3:** Yeah, this one, yeah.

**Felix:** Add Norton. Did you just give me your— oh my god.

**Speaker 3:** Yeah, I see.

**Felix:** Can I just download the VPN or—

**Speaker 3:** I think— I think you can, but, like, it's gonna— because, like, I have, like, Norton VPN standards, stuff like that, on my desktop. But I think, like, you should—

**Felix:** Could you just give me a download link, please?

**Speaker 2:** Do you have a cracked version or something?

**Speaker 3:** No, actually, I have, like, a subscription, like, for a student.

**Felix:** Ah.

**Speaker 3:** For a year.

**Felix:** This is not already—

**Speaker 3:** Just write, like, a download.

**Felix:** Download for free. Hmm.

**Speaker 3:** Uh, should I send to you the password?

**Speaker 3:** And, like, you're gonna forward to Felix?

**Felix:** Uh, can you— can you— is it a long password or—

**Speaker 3:** Yeah, it's— it's a long password.

**Felix:** Okay.

**Speaker 3:** I can give you a code.

**Felix:** Can you AirDrop it or something?

**Speaker 3:** Oh, do you have an iPhone?

**Felix:** I have a Mac.

**Speaker 3:** Oh, yeah. Sorry.

**Felix:** Jesus, this Wi-Fi.

**Speaker 3:** Okay, but, like, how to AirDrop it?

**Felix:** Yeah, that's a good call. Or add me on WhatsApp.

**Speaker 3:** Or share with AirDrop. Okay, I see.

**Speaker 2:** Yeah, um, you can text him on WhatsApp. I sent you his contact.

**Speaker 3:** Felix's MacBook Air?

**Felix:** Uh, yeah.

**Speaker 3:** What's the code?

**Felix:** I don't know.

**Speaker 3:** Enter code.

**Felix:** [code redacted].

**Speaker 3:** Okay.

**Speaker 3:** Share password is in the drop the person you're sharing the master save your contacts.

**Felix:** Right.

**Speaker 3:** I have to add you in the contacts. Okay, then.

**Felix:** What? Why? Oh, oh, do I— maybe I have to— yeah, it is for everyone.

**Felix:** Don't know.

**Speaker 3:** Maybe— wait. Oh, sorry. My bad.

**Speaker 2:** You can also just send it to me and I'll send it to Felix.

**Speaker 3:** Let's— let's try with AirDrop. Like, if it doesn't work right now, it's gonna just—

**Felix:** AirDrop chain.

**Speaker 3:** Felix Uhmann?

**Felix:** Yes.

**Felix:** Is it still the same code or—

**Speaker 3:** It's the same. It says make waiting.

**Felix:** Man, why is AirDrop so difficult to use? Okay. Uh, yes, give it to me.

**Speaker 3:** Give it to me.

**Felix:** Did you— can you drop me a password?

**Speaker 3:** Yeah. So I drop you, like, the login and the password.

**Felix:** Wow.

**Speaker 3:** Like, everything.

**Felix:** Oh, that's amazing.

**Speaker 2:** Crazy.

**Speaker 3:** Damn, that's dull. That's really dull. Cool feature.

**Felix:** Sign in. Yeah.

**Speaker 2:** Only Apple would think of that.

**Felix:** Uh, sign in, please. Oh, wow. Okay, this is— this is some technology.

**Speaker 3:** How is it called? Holy— holy— what can be holy? Holy AI.

**Felix:** Yeah, we can have the agent come up with some good names.

**Felix:** I don't know how that's— that's supposed to work. Because they just put in an API key, but instead of, like, available one API key for everybody, or— come on, this Wi-Fi is messing me up.

**Speaker 3:** You also find a challenge in schedule. You can make a project per team, send public your team to public repo, and it's for— for— it's just about your project by everybody.

**Speaker 2:** If all participants collectively have 50 euro— uh, $50, that would be insane.

**Felix:** It's already gone.

**Speaker 2:** It's already gone.

**Speaker 2:** Maybe it logs, like, your MAC address and then assigns you the $50 or something.

**Felix:** Do you know Julian?

**Speaker 2:** Yeah, we talked—

**Felix:** Yeah, we were talking to him. Yeah. I think he also, like, originally, um, Abdul was the organizer, but he dropped out because, um, his— his company is having a Christmas party this— today.

**Felix:** So Julian kind of had to come in last minute and vibe code the website and stuff.

**Speaker 2:** Damn.

**Felix:** And then Moulis is, like, so ardent organizer. I don't know how he manages to run a startup.

**Speaker 2:** Uh, that's him, right?

**Felix:** Yeah.

**Speaker 2:** Moulis.

**Speaker 3:** This one? This guy?

**Felix:** Yeah, he forgot, like, half of the slides and he came in unprepared, just started talking.

**Speaker 2:** Holy shit.

**Speaker 3:** Like, you can see how is the organization going on.

**Felix:** It's pretty rough. But that's, like, every hackathon. It's just hackathons.

**Speaker 3:** Actually, yes, like, the organization— organization, like, at the— pretty, like, all hackathons I've been in, like, it's bad.

**Felix:** Yeah, yeah.

**Speaker 3:** To be honest.

**Felix:** You know it's hackers, they don't care about, like, stuff like—

**Speaker 3:** Just, like, it's called modern.

**Felix:** Yeah, they just— they just want to build shit.

**Speaker 2:** Everything.

**Felix:** They don't care about planning and everything.

**Speaker 3:** They only came for Red Bull and, like, for free credits.

**Felix:** Uh, yeah, Red Bull. I wanted to get one. They have Red Bull over there.

**Speaker 3:** I mean, is there— uh, that— uh—

**Felix:** It's at that building.

**Speaker 2:** In the other building.

**Felix:** Like, in that— uh—

**Speaker 2:** Um, the— do you remember the room we were in when we—

**Speaker 3:** Yeah.

**Felix:** When we just walked in?

**Speaker 3:** The first room.

**Felix:** Yeah, the first room. That's where they hand out the Red Bull.

**Speaker 3:** Okay. I'm gonna go for the— for the— for the Red Bull.

**Felix:** Yeah, okay.

**Speaker 2:** Can you get me one as well?

**Speaker 3:** Yeah, sure.

**Felix:** Just grab as many as take give you, okay?

**Speaker 2:** Take as many as you want.

**Felix:** Yeah.

**Speaker 3:** Maybe you— you— like, you will, um, I don't know, maybe my, um, data is much better than yours. Maybe you can sh— uh, connect to my Wi-Fi.

**Speaker 2:** Is it Eduroam? Not Edenox.

**Felix:** Yeah, that's possible. Because, like, Eduroam is, I think, 400 people or something trying to use it. It's—

**Speaker 2:** But it's— but it's VU, man.

**Speaker 3:** So my— my Wi-Fi is called, uh, 50 Cent.

**Felix:** Okay. Also, I might head to the Mensa later.

**Speaker 2:** Do you have a Mensa?

**Felix:** Yeah, we're in the Mensa.

**Speaker 2:** Oh, right.

**Felix:** It's, like, probably right over there.

**Speaker 3:** Where's the Mensa?

**Felix:** I think if you just go somewhere near the Mensa.

**Speaker 3:** Yeah, but what is that?

**Felix:** You can smell it.

**Speaker 3:** Lunch or what?

**Felix:** Yeah, lunch.

**Speaker 2:** Oh.

**Speaker 3:** Uh.

**Felix:** Is it for free? No, it's, like, but it's 5 euros or something. You can— we can look at the menu later.

**Felix:** 50 Cent.

**Speaker 2:** Yeah.

**Speaker 3:** Sounds good. 50 Cent. And here's the passport.

**Felix:** Thanks.

**Speaker 3:** Okay, I'm gonna go.

**Speaker 2:** Good luck.

**Speaker 3:** Muchas gracias.

**Felix:** Hmm. Unable to join. The network could not be found.

**Felix:** This is— I have something.

**Speaker 2:** This is bad.

**Felix:** Oh my god.

**Speaker 2:** Each team needs to provide either a pitch video of up to 2 minutes or a live working demo. I guess we— wir können dieses Live-Demo machen, oder?

**Felix:** No.

**Speaker 2:** Uh, but a submission.

**Felix:** Deal.

**Speaker 2:** But when demo—

**Felix:** I don't know what the pitch live— ah, so yeah.

**Speaker 2:** Either a pitch video of up to 2 minutes or a live working demo.

**Felix:** Yeah.

**Speaker 2:** Hä? Warte, live as in, wir stehen vor allen Leuten und zeigen die Demo? Oder ist es eine Demo— ein Demo-Video?

**Felix:** Ich glaube, das mit dem— mit der Live-Demo für den Pitch ist nur, wenn man gewinnt, glaube ich.

**Speaker 2:** Ach so, warte, submit, project, a few short questions.

**Speaker 2:** Aber da steht "each team".

**Felix:** Ja, ich glaube, das Video musst du submitten, aber dann, falls du gewinnst, kannst du noch eine Präsentation machen.

**Speaker 2:** Okay.

**Felix:** Okay, jetzt schauen wir, ob er eine E-Mail bekommt. [code redacted]. [code redacted].

**Speaker 2:** Ich glaube, so kann ich Codex mit einem 20-Euro-Plan verwenden. So ein Chat.

**Felix:** Come on, man.

**Speaker 2:** Ah, okay. Ich hoffe, das geht sich aus für den Hackathon.

**Felix:** Was?

**Speaker 2:** Wenn ich auf Plus upgrade.

**Felix:** Äh, ich kann dir— ich kann dir eine von meinen Schlüsseln geben. Passt schon.

**Speaker 2:** Sicher?

**Felix:** Ja, ja.

**Speaker 2:** Escape this shit started.

**Felix:** Yes.

**Felix:** Come on, man.

**Felix:** How many megabytes can a VPN have?

**Speaker 2:** Boah, aber wie könnten wir Skydive in das Projekt einbinden?

**Felix:** Nein, nein, einfach jetzt nur zum Planen. Ich— ohne mich, ich würde es gerne ausprobieren.

**Speaker 2:** Ach so. Aber glaubst du—

**Felix:** Hast du schon gesehen, was Skydive kann? Das ist insane.

**Speaker 2:** Hast du mir nicht eh schon mal irgendwas in der Richtung gezeigt?

**Felix:** Nein, das ist vor ein paar Tagen rausgekommen.

**Speaker 2:** Ach so, my bad.

**Felix:** This shit is gonna blow your mind. Blow your mind out.

**Speaker 2:** Blow my back out, bro.

**Felix:** Type script.

**Speaker 2:** Let's see my calendar. Aber das frisst sicher so viele Tokens.

**Felix:** Yeah, we could.

**Felix:** Wir können ja schon anfangen.

**Speaker 2:** Jarvis.

**Felix:** Jarvis, blow my back out.

**Speaker 2:** Blow it back in again.

**Felix:** Use my password.

**Felix:** Come on, what are you doing?

**Speaker 2:** Norton. Ich hab Norton immer gehasst.

**Felix:** Slow kiss spyware.

**Speaker 3:** Those are gone.

**Felix:** No.

**Speaker 3:** Yeah, they're not gonna be anymore.

**Speaker 2:** That was to be expected.

**Felix:** Too late. Just 5 seconds after the hackathon started, all of them were gone.

**Speaker 2:** We should have been there at 10. I mean, I was.

**Felix:** Dedicated to the grind.

**Speaker 3:** Flex? I mean, uh, the Norton?

**Felix:** Um, yes. Slow, slow, but I think.

**Speaker 3:** Are you connected to my Wi-Fi or no?

**Felix:** Yeah.

**Speaker 3:** Okay.

**Felix:** Loading.

**Speaker 2:** What are you loading, man?

**Speaker 2:** That's crazy.

**Speaker 3:** Do you have the—

**Felix:** I appear to be offline.

**Speaker 3:** Do you have the credits for the sky— sky—

**Felix:** Yeah, yeah, I have $100 credit.

**Speaker 3:** Oh. You're rich billionaire.

**Felix:** Yeah. Rich in tokens. Billionaire in tokens.

**Speaker 3:** Have you seen the— how many SQC tokens he has? He has, like, about, like, 1 million credits.

**Felix:** Yeah. I mean, if you— Anthropic has so many computes, they don't care. It's so good publicity for them.

**Speaker 2:** Yeah, true.

**Felix:** Like, what the fuck are you doing, Norton?

**Felix:** I think your Wi-Fi is also slow. Am I?

**Speaker 2:** Yeah, true. Maybe. It's like.

**Felix:** Do you have—

**Speaker 2:** 20 megabytes?

**Felix:** No, do you have, like, a connection here?

**Speaker 2:** I do.

**Felix:** 5G, but—

**Speaker 2:** No, actually, actually no. It's— it's also bad for me as well.

**Felix:** Okay. Maybe I'll try my one money again.

**Speaker 2:** Maybe the reception just overall is bad.

**Felix:** Yeah, I think if so many people are in this building.

**Speaker 3:** Do you— do you need the passcode?

**Felix:** Uh, no, I already put it in.

**Speaker 3:** Oh, okay.

**Speaker 2:** Let's get on my 5G again.

**Felix:** Dude.

**Felix:** Who would have guessed that, like, this is the bottleneck right here?

**Felix:** But I think yours was so faster.

**Speaker 3:** Give 3 changes first.

**Felix:** Yeah.

**Speaker 3:** Because what is my page size?

**Felix:** Sign in.

**Felix:** What? I have an account.

**Speaker 3:** What happened?

**Speaker 3:** Oh, maybe I have to unsubscribe from my account? From my device?

**Felix:** Yeah, I have to transfer it from your device, I guess.

**Speaker 3:** But, like, it doesn't— it doesn't work for you if you go next? What— what does happen? Are you sure you want to transfer it?

**Speaker 3:** Yeah. I don't know, like, what the hell.

**Speaker 3:** Is that because, like, I had it on my phone and then on my, uh, PC? I had to transfer the subscription to my PC, you know?

**Felix:** And you can just use it on one device?

**Speaker 3:** I don't know. It doesn't work for them, I guess. They haven't made that.

**Felix:** So we're in the US now? Or—

**Speaker 3:** What?

**Felix:** Are we in the US now or—

**Speaker 3:** No, you have to put it in the United States.

**Felix:** United States.

**Felix:** Let's connect.

**Felix:** Yes.

**Felix:** Okay, we're in the homeland, guys.

**Speaker 2:** The motherland. The fatherland, sorry.

**Felix:** I think that's gonna make your internet even slower.

**Speaker 3:** Process, process. I feel like packet loss and, like, being 1000.

**Speaker 2:** 90% packet loss.

**Felix:** Yeah.

**Speaker 2:** Damn.

**Speaker 3:** Yohoo!

**Speaker 3:** Maybe, yo, maybe let's just record this and, like, send it to— that's our, uh, project. We have made, like, the skydive.

**Speaker 3:** Like, the— no, we actually have made the— what is it called? The reverse engineering of skydive.

**Speaker 2:** Holy shit.

**Speaker 3:** With agents.

**Speaker 2:** That would be funny.

**Speaker 3:** Now, what's interesting because, like, they have launched it only, like, on Mac. And for Windows it's gonna be, like, much later.

**Speaker 2:** I feel like it makes sense though.

**Speaker 3:** But, like, is Mac more like— Per se.

**Speaker 2:** Commands. Space. With Mac, you know, you know, you know all the components because it's proprietary.

**Speaker 2:** Like, every Mac has almost the same components in there. And with— with Windows, uh, laptops, it's— you can't be sure.

**Speaker 2:** And I think they can optimize more for Mac.

**Speaker 3:** Yeah, true. Yeah.

**Felix:** Hello, Skydive, can you go to Safari? And now go to TLDRAW? Okay.

**Felix:** Let's continue with the planning. So, uh, we started with, uh, having the orchestrator.

**Felix:** And so, Skydive, I want you to, like, continue, yeah, continue the drawing. What?

**Felix:** I don't know.

**Speaker 3:** Record this.

**Felix:** Yeah, Felix? Uh, you can— you can log. Okay, we— yeah, we don't need to share it.

**Felix:** No, it's good. So the input prompt comes into the orchestrator.

**Felix:** And the orchestrator recursively plans, um, our plans. So, for example, we build a rocket, and then the orchestrator plans out the high-level plan.

**Felix:** And this high-level plan is then getting split up into multiple sub-agents, I guess. Uh, no, no, not— not yet into sub-agents.

**Felix:** We first of all want to have it— yeah, so we have this, like, this high-level plan, and then the sub-agents recursively plan on this high-level plan.

**Felix:** So each step then gets a more detailed plan. And this step, this recursive planning step, continues until we come to a— come to a plan that one single agent can fulfill.

**Felix:** So, okay, what— what do you think? What's— what's, uh, our— what's our missing pieces here?

**Speaker 2:** I think— I think we can— I think we should put in more steps between the high-level plan and the sub-agents. Maybe structure the high-level plan into multiple, um, plans within— in lower or rather higher granularity.

**Felix:** Um, what do you mean by that?

**Speaker 2:** Um, so, for example, if we have a high-level plan, we have to identify what components are needed in order to— in order to realize that high-level plan.

**Speaker 2:** And maybe, um, keep, uh, decomposing these components into, um, more plans with higher granularity. So we get, like, a tree structure.

**Felix:** Yeah, that's good.

**Speaker 2:** And then, um, agents could potentially work in parallel on these plans.

**Felix:** Mm-hmm.

**Speaker 2:** And we also have to identify which plans are dependent on each other.

**Felix:** Yeah, that's good points. I think we have to have some kind of, um, oracle of multiple agents that, like, on each step they verify that this plan is consistent with each other. So we don't have a drift where the plans— if they don't can— if they can't interact with each other if you don't look at the steps next to each other.

**Felix:** I mean, we have to have some oracle steps in between where some sub-agent oracles keep on, like, verifying that all of this still works, more or less.

**Speaker 2:** Yeah, I think.

**Felix:** And then if something comes up, um, the agents will have to reconcile somehow.

**Speaker 2:** Um, but— but if something comes up where— where does the— where should the, um, where should the error be propagated to?

**Felix:** What do you mean?

**Speaker 3:** Or, like, how the error if the task fails?

**Felix:** What? He just chatted something.

**Speaker 2:** Oh.

**Felix:** Or the agent's parents. Or Neil's common parents.

**Speaker 3:** What is this?

**Felix:** This is the ChatGPT, uh, like.

**Speaker 2:** On your Wi-Fi?

**Felix:** Yeah, my girlfriend. She recreated herself. Um, yeah, what do you think?

**Felix:** What's— show it again. Show this, uh, what— what do you guys think is better?

**Speaker 2:** I think the—

**Felix:** Or maybe can we do, like, a multiple of the—

**Speaker 2:** I think the parent makes the most sense. Um, for example, if you, um, if you fail at this plan, that it propagates the error to the component plan. And maybe the component plan needs to be revised.

**Felix:** Mm-hmm.

**Speaker 2:** And then it might be a problem if both plans need to be updated. But—

**Felix:** Mm-hmm. So, yeah. Should we do this?

**Felix:** Should we have a, like, a— if you think about when we start this tree thing, at which point do we have these checks and do we stop planning at these checkpoints? Because, like, for example, if we continue all down to the end—

**Speaker 3:** Hey.

**Felix:** Oh, hey.

**Speaker 2:** How are you?

**Speaker 3:** Good.

**Speaker 2:** Are you staying here?

**Felix:** Yeah, yeah. It's for deeper planning.

**Speaker 3:** Oh, that's— okay. I thought of—

**Speaker 2:** Checkpoints.

**Speaker 3:** Uh, what's that like?

**Speaker 2:** You're done?

**Felix:** Legit, this is fucking— this is so insane.

**Speaker 2:** Do you have a program?

**Speaker 3:** Yeah, so it's my thing.

**Felix:** Did you register online or you cannot?

**Speaker 2:** Um, I mean, I have— I mean, maybe—

**Felix:** Huh?

**Speaker 2:** Maybe at each— decomposition makes sense, right? So, um, the further you go, like, for each level you have one checkpoint.

**Felix:** Mm-hmm. Yeah.

**Speaker 2:** Yeah, absolutely.

**Felix:** Yeah, if— okay, so after each decomposition, we have an agent oracle that checks if the plans are consistent with each other and we can move on to the next steps.

**Speaker 2:** Okay.

**Speaker 3:** And we ask, like, if you can register as, like, as a member? Or, like, as a participant? And, like, they say, okay, no problem.

**Speaker 2:** Maybe we should also model where— where how many agents are active in the— in the tree hierarchy.

**Felix:** What do you mean?

**Speaker 2:** Um, for example, you have a high-level orchestrator or, like, a planner. And then something gets decomposed. You can think of it like a company with, like, a—

**Felix:** Yeah.

**Speaker 2:** Like a project leader.

**Felix:** Yeah.

**Speaker 2:** And then you have some sub-project leader. And then you have the actual working class. And they report back to this guy.

**Speaker 2:** And this guy might report back to the high-level guy.

**Felix:** What is it? This is Skydive.

**Speaker 2:** Uh-huh.

**Felix:** It can, like, control your computer while you talk and it just listens. Like, it helps us plan the thing out right now.

**Speaker 2:** Oh, so and then it creates this visual map.

**Felix:** Yeah. But it can do anything. Like, I don't know, Skydive, check my WhatsApp.

**Felix:** Uh, what's the unread message right there? Scroll down.

**Felix:** Click on the link.

**Speaker 2:** Yeah.

**Felix:** That's pretty cool, right?

**Speaker 3:** So how is it called, again?

**Felix:** Skydive. It's from OpenAI.

**Speaker 3:** OpenAI.

**Felix:** Yeah, it's gonna be released in Europe soon, probably. Hopefully.

**Speaker 3:** How do you— you use a VPN to—

**Felix:** Yeah, we're in the US right now. Uh, go back to TLDRAW.

**Speaker 2:** Please.

**Felix:** Okay, where— where were we?

**Speaker 3:** Well, I think we set up— we kind of got—

**Felix:** Last topic: agent activity by level.

**Speaker 2:** Um, what?

**Speaker 2:** Um, where we— where we—

**Felix:** The working class.

**Speaker 2:** Yeah, yeah.

**Felix:** And the— okay. Not active agent. But why do we need the agent count?

**Felix:** Like, don't we just want to swarm as much as possible, right?

**Speaker 2:** Yeah, no, we— I wanted to know where we position agents in the— in the hierarchy.

**Felix:** Mm-hmm.

**Speaker 3:** Oh, that's a good point, yeah.

**Felix:** Mm-hmm.

**Speaker 2:** Yeah, that's what I thought.

**Felix:** Okay. Let's put this in.

**Felix:** But I guess, now, how deep can this hierarchy nest? Is it just, uh, recursive until— yeah, yeah, we have the— the component plan or, like, n depth, right?

**Speaker 2:** I think each agent at the granularity configure it out themselves, right?

**Felix:** Mm-hmm. Yeah. Also, then we have to have some grader that says when the plan is deep enough.

**Speaker 2:** Yeah. Ah, okay, so, uh, so something outside of the hierarchy.

**Felix:** Yeah, yeah. We have these, uh, these agent oracles. And the graders are outside of this structure, like, as a verifier.

**Speaker 2:** Mm-hmm.

**Felix:** That keeps the thing on track.

**Speaker 2:** Mm-hmm, okay.

**Felix:** Because if we just slop it, it's— we— if we just don't verify anything, I think it will just go off the rails and.

**Speaker 2:** Yeah.

**Felix:** Produce something incoherent.

**Speaker 2:** Yeah.

**Felix:** Okay, Skydive, is there anything else, uh, that you see, like, some issues in this plan?

**Speaker 2:** Child inputs. What do you mean with child inputs?

**Speaker 2:** Probably what they get from this guy.

**Felix:** Or is there a child agent needs from this parent? Oh, like, you mean how we— how we propagate this information. But I mean, I think the— the planner should— What each child needs and where it comes from.

**Felix:** Yeah, but, uh, that's, like, the orchestrator should decide which child gets what, right?

**Speaker 2:** I think—

**Felix:** So where's the open issue?

**Felix:** And what would you suggest we do for this?

**Speaker 2:** Do you think this is necessary, guys?

**Speaker 2:** Um, but if we go from the real world, what happens is the boss gives its project planner, like, a— like the high— the high-level plan.

**Felix:** Mm-hmm.

**Speaker 2:** And the project planner then defines, like, a higher granularity.

**Felix:** Mm-hmm.

**Speaker 2:** And his workers then get a higher granularity plan.

**Felix:** Yeah.

**Speaker 2:** So they just get a task, basically.

**Felix:** Yeah.

**Speaker 2:** And they don't have— they just focus on this task and they don't need to know high-level information.

**Felix:** Yeah, I think— I think that's— that's— we don't— like, the planner or the— yeah, the planner should always give only as much context as is needed for this end-to-end task to the sub-agent. And the planner should kind of decide the boundaries of where a task stops and what can be fulfilled end-to-end.

**Speaker 2:** Okay, what else could be missing?

**Felix:** And add that into the thing somehow.

**Speaker 2:** Um, what else do we need? Is there some missing gaps here?

**Felix:** Mm-hmm.

**Speaker 2:** Yes.

**Felix:** Skydive, is there something else?

**Speaker 2:** Mm-hmm. But the inputs we have defined, no?

**Felix:** Yeah.

**Speaker 2:** Yeah, this is— but this is something— I meant, each task— yeah, this is— this is decided by the— by the orchestrators.

**Felix:** Okay. Is it— is the plan complete now? Can we start working or do you see anything else?

**Felix:** Yeah, okay, no, that's good.

**Speaker 2:** I guess we should always start from a prototype.

**Felix:** Okay. Guys, what do you think?

**Speaker 2:** Sounds good.

**Speaker 2:** This looks like a genuine plan. Looks kind of sloppy, though.

**Felix:** Um, okay.

**Felix:** Good.

**Felix:** So, next step.


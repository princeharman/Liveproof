# LiveProof threat model

LiveProof is a browser-based liveness demo. It uses active prompts and signals from the camera and microphone to make simple presentation attacks harder; it is not an identity proof or a security boundary.

## What LiveProof is designed to detect

- **Printed photos:** A static print cannot perform the requested blink, head-turn, or smile actions. Face and motion checks can flag an unresponsive image.
- **Simple screen replays:** Randomized prompts require a response to the current challenge. A fixed recording is unlikely to provide the required face motion, spoken digits, and synchronized mouth movement.
- **A second person in frame:** Face-count monitoring flags multiple detected faces during a session.
- **No-motion spoofs:** Face-motion and pose signals can flag a face that remains unnaturally still.

These are heuristic checks, not guarantees. Results depend on camera quality, lighting, detector accuracy, and the behavior of the presentation attack.

## What LiveProof does not defend against

- **Virtual cameras or injected video:** A virtual camera can supply an arbitrary stream, and the browser cannot prove that frames came directly from a physical camera.
- **Real-time face swaps or generated video:** A system that responds to prompts with plausible facial movement and synchronized speech may pass the active challenges.
- **Client-side tampering:** Verification and scoring run in the user's browser. A user who modifies the page, JavaScript, or client state can alter or forge the displayed verdict; the result is not independently authenticated by a server.
- **Passive presentation-attack detection:** LiveProof does not analyze texture, moiré patterns, screen reflections, or other specialized passive presentation-attack signals.

## What a production version needs

- **Server-side verification:** Treat browser results as untrusted input. Verify the session evidence and enforce the final decision on a trusted service.
- **A signed session nonce:** Issue a unique, short-lived nonce and bind each randomized challenge and its evidence to that session. Reject expired, duplicated, or mismatched evidence to reduce replay.
- **Attestation:** Use platform or device attestation where available to raise confidence that the expected client is running. Attestation is not universally available in browsers and should not be treated as proof that the camera feed is genuine.

Production deployment would also require a privacy review, clear user consent, secure transport, abuse monitoring, and accessible alternatives for users who cannot perform a particular challenge.

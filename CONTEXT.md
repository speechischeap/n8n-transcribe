# Speech is Cheap on n8n

The official n8n community node package (`@speechischeap/n8n-nodes-speechischeap`) for Speech is Cheap. It lets n8n users transcribe audio files via URL or binary upload, fetch or cancel transcriptions, inspect live call captures, and receive completion webhooks from both the Jobs API and Capture.

## Language

### Transcribing

**Audio**:
The audio or video file a user wants transcribed, supplied as a public/pre-signed URL or n8n binary data.
_Avoid_: Media, recording (except when describing telephony captures)

**Transcription**:
One run of the Jobs API on one Audio, as n8n users see it.
_Avoid_: Job (the API's name, fine in internal API code)

**Transcription ID**:
The identifier the API assigns to a Transcription, ending in `-sic`.
_Avoid_: Job ID in user-facing copy

**Capture**:
A live-streamed audio session received by Speech is Cheap Capture (`capture.speechischeap.com`), muxed into mono or multi-channel audio, and transcribed automatically.

**Skipped capture**:
A Capture that ends without a Transcription because it was empty (`no_audio`), shorter than 1 second (`duration_below_minimum`), or shorter than 6 seconds with under 200 ms of audio above -45 dBFS on every track (`silence_only`). It costs nothing and sends no callback.
_Avoid_: Dropped call, failed capture

**Private transcription**:
A Transcription whose input URL Speech is Cheap redacts and whose Segments it deletes 12 hours after completion.

### Results

**Segment**:
A timed slice of a Transcription with its own text, confidence, and language, plus a Speaker, Audio label, or word timings when requested.
_Avoid_: Line item, chunk

**Transcript**:
The text of a completed Transcription, assembled from its Segments.
_Avoid_: Transcription (for the text itself)

**Subtitles**:
The Transcript as timed cues in SRT or VTT format.
_Avoid_: Captions

**Speaker**:
The voice or channel a Segment is attributed to, named `A`, `B`, and so on, or mapped to a Capture channel's friendly label (such as `caller` or `agent`).
_Avoid_: Speaker label

**Audio label**:
The kind of sound in a Segment, such as `speech`, `music`, or `silence`.
_Avoid_: Tag, class

### Options and billing

**Add-on**:
A paid option billed per audio minute on top of transcription: Speaker parsing, word timings, or Audio labels.
_Avoid_: Feature, extra

**Split channels**:
An option that treats each audio channel as its own Speaker, as in a stereo call recording or multi-track Capture.

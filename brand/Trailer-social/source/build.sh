#!/usr/bin/env bash
# Builds the social cut of the trailer end to end: picture, soundtrack, voiceover, mix, and the
# 16:9, 9:16 and 4:5 videos. See ../README.md for what each step does and what it needs.
#
#   bash build.sh            everything
#   SKIP_RENDER=1 bash build.sh   reuse ../build/video.mp4 (when only sound or captions changed)
set -euo pipefail
cd "$(dirname "$0")"
B=../build
PY=$B/tts/venv/bin/python
FFMPEG=${FFMPEG:-ffmpeg}

[ -n "${SKIP_RENDER:-}" ] || node render.mjs
node render.mjs --cues
python3 music.py $B/cues.json $B/music.wav
$PY voice.py $B
python3 mix.py $B/music.wav $B/vo.wav $B/mix.wav

# loudness for the platforms: -14 LUFS integrated, -1 dB true peak, measured first, then applied
measure=$($FFMPEG -hide_banner -nostats -i $B/mix.wav -af loudnorm=I=-14:TP=-1:LRA=11:print_format=json -f null - 2>&1 | python3 -c '
import json, sys
text = sys.stdin.read()
start = text.rindex("{")
m = json.loads(text[start:text.index("}", start) + 1])
print("measured_I=%s:measured_TP=%s:measured_LRA=%s:measured_thresh=%s:offset=%s" % (m["input_i"], m["input_tp"], m["input_lra"], m["input_thresh"], m["target_offset"]))')
$FFMPEG -y -v error -i $B/mix.wav -af "loudnorm=I=-14:TP=-1:LRA=11:$measure:linear=true,aresample=48000" -c:a pcm_s16le $B/mix-norm.wav

# ffmpeg's own AAC encoder put a full-scale click into this mix (at 44.26 s); the Fraunhofer one does not
if $FFMPEG -hide_banner -encoders 2>/dev/null | grep -q libfdk_aac; then AAC=(-c:a libfdk_aac -b:a 256k); else AAC=(-c:a aac -aac_coder fast -b:a 320k); fi
$FFMPEG -y -v error -i $B/video.mp4 -i $B/mix-norm.wav -map 0:v -map 1:a -c:v copy "${AAC[@]}" -shortest -movflags +faststart ../dlway-trailer-social-16x9.mp4
cp $B/captions.srt ../dlway-trailer-social.srt
$PY social.py ../dlway-trailer-social-16x9.mp4 ..
echo "done: $(cd .. && pwd)"

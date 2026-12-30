//! Stereo waveform-similarity overlap-add. The analysis cursor is independent
//! of the alignment offset so matching cannot accumulate transport drift.
use super::{AudioSource, Frame};
use std::collections::VecDeque;

pub(super) struct Tempo {
    input: VecDeque<Frame>,
    tail: Vec<Frame>,
    output: Vec<Frame>,
    hop: usize,
    cursor: f64,
    next: usize,
    started: bool,
}
pub(super) fn read(source: &mut AudioSource) -> Option<Frame> {
    let l = source.next()? as f64;
    let r = if source.channels() == 1 {
        l
    } else {
        source.next()? as f64
    };
    Some([l, r])
}
impl Tempo {
    pub(super) fn new(rate: f64) -> Self {
        let hop = ((rate * 0.016) as usize).max(16);
        Self {
            input: VecDeque::with_capacity(hop * 4),
            tail: vec![[0.; 2]; hop],
            output: Vec::with_capacity(hop),
            hop,
            cursor: 0.,
            next: 0,
            started: false,
        }
    }
    pub(super) fn reset(&mut self) {
        self.input.clear();
        self.output.clear();
        self.next = 0;
        self.started = false;
        self.cursor = 0.;
    }
    pub(super) fn next(
        &mut self,
        mut pull: impl FnMut() -> Option<Frame>,
        speed: f64,
    ) -> Option<Frame> {
        if self.next < self.output.len() {
            self.next += 1;
            return Some(self.output[self.next - 1]);
        }
        if speed == 1.0 && !self.started {
            return self.input.pop_front().or_else(|| pull());
        }
        let h = self.hop;
        let center = self.cursor.floor() as usize;
        while self.input.len() < center + 2 * h + h / 2 {
            if let Some(x) = pull() {
                self.input.push_back(x)
            } else {
                break;
            }
        }
        if self.input.len() <= center {
            return None;
        }
        let mut start = center;
        let full = self.input.len() >= center + 2 * h;
        if self.started && full && speed != 1.0 {
            let mut best = f64::NEG_INFINITY;
            let stride = (h / 80).max(1);
            let end = (center + h / 2).min(self.input.len() - 2 * h);
            // Match both channels at the same offset. Bounded coarse search
            // followed by a sample-resolution refinement, including at 192 kHz.
            for pass in 0..2 {
                let (from, to, step) = if pass == 0 {
                    (center.saturating_sub(h / 2), end, stride)
                } else {
                    (start.saturating_sub(stride), end.min(start + stride), 1)
                };
                for k in (from..=to).step_by(step) {
                    let (mut dot, mut energy) = (0., 1.);
                    for i in (0..h).step_by(stride) {
                        let [a, b] = self.input[k + i];
                        let [l, r] = self.tail[i];
                        dot += a * l + b * r;
                        energy += a * a + b * b;
                    }
                    let score = dot / energy.sqrt();
                    if score > best {
                        best = score;
                        start = k
                    }
                }
            }
        }
        self.output.clear();
        let count = h.min(((self.input.len() as f64 - self.cursor) / speed).ceil() as usize);
        for i in 0..count {
            let frame = self
                .input
                .get(start + i)
                .copied()
                .unwrap_or_else(|| self.input[center + (i as f64 * speed) as usize]);
            let t = if self.started {
                i as f64 / h as f64
            } else {
                1.0
            };
            self.output.push(std::array::from_fn(|c| {
                self.tail[i][c] * (1.0 - t) + frame[c] * t
            }));
            self.tail[i] = self.input.get(start + i + h).copied().unwrap_or(frame);
        }
        self.started = speed != 1.;
        self.cursor += count as f64 * speed;
        let discard = (self.cursor.floor() as usize)
            .saturating_sub(if self.started { h / 2 } else { 0 })
            .min(self.input.len());
        self.input.drain(..discard);
        self.cursor -= discard as f64;
        self.next = 1;
        self.output.first().copied()
    }
}

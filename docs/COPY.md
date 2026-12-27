# The words of our film

Written before the pictures. The film is spoken; the pictures wait for the words (`examples/film/film.words.js` holds when each word is said).

**Who watches:** people who make videos with code, or let an AI write them.
**Their problem:** a change takes seconds, but every change means waiting minutes for the whole video.
**What we solve:** the video is there again after one second.
**What they should do:** give the link to their AI.

| | Spoken | On screen |
|---|---|---|
| **Hook** | You fix one typo. Now wait two minutes. | A summer menu with a typo. One letter is typed in, and the export begins: 2:49 left |
| **Problem** | If you make videos with code, or your AI does it for you, you know this. Every little change, and the whole video renders again. | Code on the left, the video on the right. One price changes, and the bar goes back to 0 % |
| | New colour? Two minutes. Tall version? Two minutes. Ten changes, and twenty minutes are gone. | A list of ten changes, each with its bar, and the time added up |
| | Why so slow? Because the usual way opens your video in a browser, and takes a screenshot of every single frame. | A browser window, a camera, 3,600 screenshots |
| **Solution** | Blinkreel skips the browser. Your code goes straight to the graphics card, and comes out as a video. | Browser and camera fall away. Code, graphics card, video |
| | Same video. Same computer. One second. | Both bars in real time, 150× faster |
| | Typo? Done. Colour? Done. Tall version? Done. | The three changes from the beginning, one second each |
| **What to do** | Blinkreel is free and open source. Give your AI this link, and stop waiting for your videos. | The name and the sentence for the AI |

## Rules for the words

- Hook, problem, solution, what to do, in this order.
- Every number is measured (`examples/film/numbers.js`) and rounded against us: "two minutes" for 2 min 49 s, "twenty minutes" for 28, "one second" for 0.96 s, 150 times for 176.
- No other tool is named. The comparison is with the usual way, which is a way and not a product.
- Requirements and small print stand on the project page, not in the film.
- Words on the screen say less than the voice, never something else.

# RigMatch scoreboard: privacy

The scoreboard collects Speed score results that people choose to share. It's anonymous. Nothing it keeps says who sent a result or which computer it came from.

## When anything is sent

A result is sent only when you press Share on it in RigMatch (My PC › Speed score). No other result is sent, and none goes out in the background.

Opening Speed score in versions after 0.13.0 reads the board so it can show it to you. That request says which tier to show and nothing about you, your PC or your results. The scoreboard page on the website does the same.

## What is sent and kept

- The tier and its model (for example Standard, `qwen3:8b`), the model file's digest and its quantization
- The test version and context size
- The speeds: reading and writing in tokens a second, the load time, and how much of the model sat on the graphics card
- The graphics card's name and memory, and the driver, Ollama and RigMatch versions
- A random id made when the Share dialog opens, so a result sent twice is counted once. It's made fresh each time and links to nothing.
- The day it arrived (not the time)

## What is not sent or kept

No name, account, email, host name, user name or file paths. No prompts, answers or chats. No time of day. I don't store your internet address.

## Your internet address

Your address reaches Cloudflare, which runs the scoreboard, because every request on the internet carries one. The scoreboard doesn't store it, and request logging is off.

To stop one place from flooding the board, it counts results per address per day like this. It mixes the address with a random value made for that day, hashes the mix, and keeps only the hash and a count. Once the day ends (UTC), it deletes the random value, hashes and counts. After that, nothing is left to connect a result to an address.

## Who can see results

- **Anyone:** the board, which gives each graphics card's result count and median speeds (`/v1/cards`).
- **Me, the maintainer (Dave Euson):** the individual results in the database, so I can take junk off the board.

I don't sell or share results with anyone else.

## Removing a result

Nothing links a result to you, so the scoreboard can't find yours later. That's the cost of being anonymous. If a result looks wrong (impossible speeds, a fake card), I take it off the board by hand.

## Where it runs

On Cloudflare Workers, with the results in Cloudflare's D1 database. The code is in this folder, and this file's history on GitHub shows every change to it.

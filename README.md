# Cyber Audio Tattoo Lab

Ek public-ready cyber web tool jo audio ko cyber-style image ya tattoo concept me convert karta hai aur final artwork ke andar hidden scan signature embed karta hai. Scanner page us signature ko decode karke paired audio play karta hai.

## Features

- Audio upload ya live microphone recording
- Browser speech capture se transcript plus prompt workflow
- Cyber tattoo or poster generator with VFX-style visuals
- Hidden scan signature inside the final artwork
- Custom scanner page with image upload, live camera, and multi-angle auto scan
- Public scanner and player links for internet users on different networks

## Run Local

```bash
node server.js
```

Phir browser me open karo:

```text
http://localhost:3000
```

## Environment Variables

`.env.example` me basic values di hui hain:

```text
PORT=3000
PUBLIC_BASE_URL=https://your-domain.com
DATA_DIR=./data
```

- `PUBLIC_BASE_URL`: public domain jahan app host hogi. Isi se scanner aur player ke links generate honge.
- `DATA_DIR`: persistent storage path jahan saved projects, images, aur audio metadata store honge.

## Public Deploy

Agar aap chahte ho ki koi bhi user internet par aake tool use kare aur alag network se bhi scan/player khol sake, to app ko public hosting par deploy karo aur:

1. public domain add karo
2. `PUBLIC_BASE_URL` us domain par set karo
3. `DATA_DIR` ko persistent disk ya mounted volume par point karo

Is repo me `render.yaml` add hai, isliye Render par deploy easiest rahega.

## Important Product Note

Generic `Google Lens` ya normal image search scanner ko kisi arbitrary image se custom audio play karne ke liye directly control nahi kiya ja sakta. Yeh Google ke scan behavior par depend karta hai, aur third-party custom action ko arbitrary image par force nahi karta.

Is build ka reliable public flow yeh hai:

- user audio upload ya record kare
- tool cyber artwork generate kare
- artwork me hidden cyber signature embed ho
- user public scanner page open kare
- scanner page image ya camera se signature decode kare
- paired audio player open ya autoplay ho

Yeh flow alag-alag networks par tab kaam karega jab app public internet par host ho.

## Best Hosting Options

- Render: current codebase ke liye easiest, kyunki Node web service aur persistent disk dono mil jaate hain
- Railway: quick deploy aur volume support ke saath achha option
- Fly.io: global app hosting plus attached volumes, lekin thoda zyada ops setup chahiye

## Not Ideal For Current Build

- Vercel or Netlify current form me best fit nahi hain, kyunki yeh build local file persistence use karta hai. Un platforms ke liye app ko object storage plus database architecture me shift karna better rahega.

## Suggested Next Upgrade

- OpenAI speech-to-text plus real image generation API integration
- object storage for audio and images
- database for project metadata
- stronger print-safe marker for real tattoo posters
- mobile-first scanner app or PWA

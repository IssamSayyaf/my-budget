// Curated, clustered picks for the Markets watchlist picker. Every symbol
// here was validated against the quote API. This is a starting menu, not a
// limit — the search box in the same dialog covers Yahoo's whole universe,
// and any symbol can also be typed manually.
export const CATALOG = [
  {
    group: '🌍 World ETFs',
    items: [
      { symbol: 'VWCE.DE', name: 'Vanguard FTSE All-World (Acc)' },
      { symbol: 'VWRL.AS', name: 'Vanguard FTSE All-World (Dist)' },
      { symbol: 'IWDA.AS', name: 'iShares Core MSCI World (Acc)' },
      { symbol: 'EUNL.DE', name: 'iShares Core MSCI World (Acc, Xetra)' },
    ],
  },
  {
    group: '🇺🇸 S&P 500 & Nasdaq ETFs',
    items: [
      { symbol: 'SXR8.DE', name: 'iShares Core S&P 500 (Acc, EUR)' },
      { symbol: 'VUSA.AS', name: 'Vanguard S&P 500 (Dist, EUR)' },
      { symbol: 'CSPX.L', name: 'iShares Core S&P 500 (Acc, USD)' },
      { symbol: 'SPY', name: 'SPDR S&P 500 (US)' },
      { symbol: 'VOO', name: 'Vanguard S&P 500 (US)' },
      { symbol: 'QQQ', name: 'Invesco QQQ — Nasdaq-100 (US)' },
    ],
  },
  {
    group: '🇪🇺 Europe ETFs',
    items: [
      { symbol: 'EXSA.DE', name: 'iShares STOXX Europe 600' },
      { symbol: 'MEUD.PA', name: 'Amundi Core STOXX Europe 600' },
      { symbol: 'VEUR.AS', name: 'Vanguard FTSE Developed Europe' },
    ],
  },
  {
    group: '🌏 Emerging-markets ETFs',
    items: [
      { symbol: 'IS3N.DE', name: 'iShares Core MSCI EM IMI (Acc)' },
      { symbol: 'EIMI.L', name: 'iShares Core MSCI EM IMI (USD)' },
      { symbol: 'VFEM.AS', name: 'Vanguard FTSE Emerging Markets' },
    ],
  },
  {
    group: '💰 Dividend ETFs',
    items: [
      { symbol: 'VHYL.AS', name: 'Vanguard All-World High Dividend' },
      { symbol: 'ZPRG.DE', name: 'SPDR S&P Global Dividend Aristocrats' },
      { symbol: 'TDIV.AS', name: 'VanEck Developed Dividend Leaders' },
    ],
  },
  {
    group: '🏦 Bond ETFs',
    items: [
      { symbol: 'VAGF.DE', name: 'Vanguard Global Aggregate Bond (EUR-hedged)' },
      { symbol: 'AGGH.MI', name: 'iShares Core Global Aggregate Bond' },
    ],
  },
  {
    group: '🥇 Gold & commodities',
    items: [
      { symbol: '4GLD.DE', name: 'Xetra-Gold (physical, EUR)' },
      { symbol: 'SGLN.L', name: 'iShares Physical Gold' },
      { symbol: 'GC=F', name: 'Gold futures (USD)' },
      { symbol: 'SI=F', name: 'Silver futures (USD)' },
      { symbol: 'CL=F', name: 'Crude-oil futures (USD)' },
    ],
  },
  {
    group: '🖥 US stocks',
    items: [
      { symbol: 'AAPL', name: 'Apple' },
      { symbol: 'MSFT', name: 'Microsoft' },
      { symbol: 'GOOGL', name: 'Alphabet (Google)' },
      { symbol: 'AMZN', name: 'Amazon' },
      { symbol: 'NVDA', name: 'NVIDIA' },
      { symbol: 'META', name: 'Meta' },
      { symbol: 'TSLA', name: 'Tesla' },
      { symbol: 'BRK-B', name: 'Berkshire Hathaway' },
    ],
  },
  {
    group: '🏭 European stocks',
    items: [
      { symbol: 'ASML.AS', name: 'ASML' },
      { symbol: 'SAP.DE', name: 'SAP' },
      { symbol: 'SIE.DE', name: 'Siemens' },
      { symbol: 'AIR.PA', name: 'Airbus' },
      { symbol: 'MC.PA', name: 'LVMH' },
      { symbol: 'OR.PA', name: "L'Oréal" },
      { symbol: 'ALV.DE', name: 'Allianz' },
      { symbol: 'NOVO-B.CO', name: 'Novo Nordisk' },
    ],
  },
  {
    group: '₿ Crypto',
    items: [
      { symbol: 'BTC-EUR', name: 'Bitcoin (EUR)' },
      { symbol: 'ETH-EUR', name: 'Ethereum (EUR)' },
      { symbol: 'BTC-USD', name: 'Bitcoin (USD)' },
      { symbol: 'ETH-USD', name: 'Ethereum (USD)' },
      { symbol: 'SOL-USD', name: 'Solana (USD)' },
      { symbol: 'XRP-USD', name: 'XRP (USD)' },
      { symbol: 'ADA-USD', name: 'Cardano (USD)' },
      { symbol: 'DOGE-USD', name: 'Dogecoin (USD)' },
    ],
  },
  {
    group: '📊 Indices',
    items: [
      { symbol: '^GSPC', name: 'S&P 500' },
      { symbol: '^NDX', name: 'Nasdaq-100' },
      { symbol: '^GDAXI', name: 'DAX' },
      { symbol: '^STOXX50E', name: 'Euro Stoxx 50' },
      { symbol: '^FTSE', name: 'FTSE 100' },
      { symbol: '^N225', name: 'Nikkei 225' },
    ],
  },
];

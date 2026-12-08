# UnitScout

UnitScout is a storage auction analysis tool built for auction buyers. It streamlines the transition from reviewing unit photos to calculating maximum bid thresholds and planning cleanouts.

## Live App

[Open UnitScout](https://unitscout-570445924473.us-east1.run.app)

## Key Features

- **Listing Import & Manual Photo Upload**:
  - Direct listing import for Bid13 and StorageTreasures auctions.
  - Manual photo upload with reference links for other auction platforms.
- **Inventory & Resale Valuation**:
  - Gemini AI photo analysis and inventory reconciliation.
  - Excludes facility fixtures (doors, tracks, lighting) and unverified closed box contents from resale and comp valuations.
  - Ranked Top 10 candidate shortlist with support for item-level exclusions, comparable exclusions, and automatic promotion of the next eligible candidate.
- **Pickup & Costs Estimator**:
  - Configurable transport profiles (pickup trucks, vans, open/enclosed trailers) with interior dimensions, door clearances, and payload limits.
  - Round-trip distance tracking, stop adjustments (e.g. dump/donation stops), fuel/mileage rates, labor, rental fees, and disposal costs.
  - Auction fees, buyer's premium, deposit handling, and applicable taxes.
- **Max Bid Calculator & Cleanout Checklist**:
  - Real-time Max Bid estimation against target profit margins across Quick Sale and Patient Sale scenarios.
  - Cleanout checklist accounting for all items and unknown-content boxes.

## Local Setup

### 1. Environment Configuration

Copy the example environment file to `.env`:

```bash
cp .env.example .env
```

Open `.env` and configure your API keys:

- **`GEMINI_API_KEY`** (*Required*): API key from Google AI Studio or Google Cloud for Gemini model analysis.
- **`GOOGLE_CLOUD_VISION_API_KEY`** (*Optional*): Google Cloud Vision API key for enhanced visual lookup and comparable detection.

### 2. Install Dependencies

```bash
npm install
```

### 3. Start the Development Server

```bash
npm run dev
```

The application will run at [http://localhost:3000](http://localhost:3000).

## Build & Validation

- **Type Check**: `npm run lint` (`tsc --noEmit`)
- **Production Build**: `npm run build`

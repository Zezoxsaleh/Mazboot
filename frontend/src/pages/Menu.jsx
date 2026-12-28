
import { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useApp } from '../context/AppContext'
import { useCart } from '../context/CartContext'
import  Badge   from '../components/Badge.jsx'
import  Btn  from '../components/Button'
import { fetchRestaurantById, submitReview, fetchReviews, fetchRatingEligibility, submitItemRating } from '../api/restaurants'
import { OFFERS } from '../data/offers'
import { resolveImage } from '../api/config'

 export default function Menu() {
  const { id } = useParams();
  const { user } = useApp();
  const { addToCart, cart } = useCart();
  const navigate = useNavigate();

  const [restaurant, setRestaurant] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeCategory, setActiveCategory] = useState("All");
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewText, setReviewText] = useState("");
  const [reviewError, setReviewError] = useState("");
  const [reviews, setReviews] = useState([]);
  const [offerSelections, setOfferSelections] = useState({});
  const [eligibility, setEligibility] = useState(null);

  useEffect(() => {
    const loadRestaurant = async () => {
      try {
        const data = await fetchRestaurantById(id);
        setRestaurant(data);
        const [reviewRows, elig] = await Promise.all([
          fetchReviews(id).catch(() => data?.reviews || []),
          user ? fetchRatingEligibility(id).catch(() => null) : Promise.resolve(null),
        ]);
        setReviews(reviewRows || []);
        setEligibility(elig);
      } catch (error) {
        console.error('Failed to load restaurant:', error);
        setError(error.message || 'Failed to load restaurant details.');
      } finally {
        setLoading(false);
      }
    };
    loadRestaurant();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, user?.email]);

  const userReview = user ? reviews.find(r => r.user === user.name) : null;

  if (loading) return <div style={{ textAlign: "center", padding: "40px" }}>Loading restaurant...</div>;
  if (error) return (
    <div style={{
      maxWidth: 600,
      margin: "80px auto",
      padding: 24,
      textAlign: "center",
      background: "var(--bg2)",
      border: "1px solid var(--border)",
      borderRadius: "var(--radius)"
    }}>
      <div style={{ fontSize: 48, marginBottom: 16 }}>⚠️</div>
      <h2 style={{ color: "var(--red)", marginBottom: 12 }}>Error Loading Restaurant</h2>
      <p style={{ color: "var(--text2)", marginBottom: 20 }}>{error}</p>
      <button
        onClick={() => window.location.reload()}
        style={{
          padding: "8px 16px",
          background: "var(--primary)",
          color: "white",
          border: "none",
          borderRadius: "var(--radius)",
          cursor: "pointer"
        }}
      >
        Refresh Page
      </button>
    </div>
  );
  if (!restaurant) return <div>Restaurant not found</div>;

  const categories = ["All", ...new Set(restaurant.items.map(i => i.category))];
  const filtered = restaurant.items.filter(i => activeCategory === "All" || i.category === activeCategory);
  const cartItems = cart.reduce((acc, c) => ({ ...acc, [c.id]: c.qty }), {});

  const displayRating = reviews.length
    ? (reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length).toFixed(1)
    : restaurant.rating;

  const handleSubmitReview = async () => {
    if (!user) {
      navigate("/auth");
      return;
    }
    if (!reviewText.trim()) {
      setReviewError("Please add a review before submitting.");
      return;
    }
    if (userReview) {
      setReviewError("You have already submitted a review for this restaurant.");
      return;
    }

    try {
      await submitReview(restaurant.id, { rating: reviewRating, comment: reviewText.trim() });
      setReviews(await fetchReviews(restaurant.id));
      setEligibility(await fetchRatingEligibility(restaurant.id).catch(() => eligibility));
      setReviewText("");
      setReviewRating(5);
      setReviewError("");
    } catch (error) {
      console.error('Failed to submit review:', error);
      setReviewError(error.message || "Failed to submit review. Please try again.");
    }
  };

  const handleRateItem = async (item, rating, comment) => {
    const result = await submitItemRating(item.id, rating, comment);
    setRestaurant((prev) => ({
      ...prev,
      items: prev.items.map((i) => i.id === item.id
        ? { ...i, rating: result.itemRatingAverage ?? i.rating, ratingCount: result.itemRatingCount ?? i.ratingCount }
        : i),
    }));
    setEligibility(await fetchRatingEligibility(restaurant.id).catch(() => eligibility));
  };

  console.log('ID:', restaurant.id, '| type:', typeof restaurant.id);
console.log('OFFERS keys:', Object.keys(OFFERS));
console.log('Match:', OFFERS[restaurant.id]);

  return (
    <div style={{ maxWidth: 1200, margin: "0 auto", padding: "40px 24px" }}>
      {/* Back + header */}
      <div style={{ animation: "fadeUp 0.4s ease" }}>
        <button onClick={() => navigate("/")} style={{
          background: "none", border: "none", color: "var(--amber)", cursor: "pointer",
          fontFamily: "'DM Sans', sans-serif", fontSize: 14, marginBottom: 20, padding: 0, display: "flex", alignItems: "center", gap: 6,
        }}>← Back to Restaurants</button>

        <div style={{
          background: `linear-gradient(135deg, ${restaurant.coverColor} 0%, var(--bg2) 100%)`,
          borderRadius: "var(--radius-lg)", padding: "32px 36px", marginBottom: 36,
          border: "1px solid var(--border)", display: "flex", alignItems: "center", gap: 24,
        }}>
          <div style={{ flexShrink: 0, width: 120, height: 120 }}>
            <img src={restaurant.image} alt={restaurant.name} style={{ width: "100%", height: "100%", objectFit: "cover", borderRadius: "var(--radius)" }} />
          </div>
          <div style={{ flex: 1 }}>
            <h1 style={{ fontFamily: "'Playfair Display', serif", fontSize: 36, fontWeight: 900, marginBottom: 8 }}>{restaurant.name}</h1>
            <div style={{ display: "flex", gap: 16, fontSize: 14, color: "var(--text2)", flexWrap: "wrap" }}>
              <span>⭐ {displayRating}</span>
              <span>{reviews.length ? `${reviews.length} review${reviews.length > 1 ? "s" : ""}` : "No reviews yet"}</span>
              <span>⏱️ {restaurant.deliveryTime.min}–{restaurant.deliveryTime.max} min</span>
              <span>🍽️ {restaurant.cuisine}</span>
              <span>💳 Min {restaurant.minOrder} EGP</span>
            </div>
            <p style={{ marginTop: 10, color: "var(--text2)", fontSize: 14 }}>{restaurant.description}</p>
          </div>
        </div>
      </div>

      {/* Category filter */}
      <div style={{ display: "flex", gap: 8, marginBottom: 32, flexWrap: "wrap" }}>
        {categories.map(cat => (
          <button key={cat} onClick={() => setActiveCategory(cat)} style={{
            padding: "8px 18px", borderRadius: 8, fontSize: 14, fontWeight: 500, cursor: "pointer",
            fontFamily: "'DM Sans', sans-serif", transition: "all 0.2s",
            background: activeCategory === cat ? "var(--amber)" : "var(--bg2)",
            color: activeCategory === cat ? "#1a1200" : "var(--text2)",
            border: activeCategory === cat ? "1px solid var(--amber)" : "1px solid var(--border)",
          }}>{cat}</button>
        ))}
      </div>

      {/* Items */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: 16, marginBottom: 48 }}>
        {filtered.map((item, i) => (
          <MenuItem key={item.id} item={item} qtyInCart={cartItems[item.id] || 0}
            onAdd={(addons) => addToCart(restaurant.id, item, addons, restaurant.name)}
            delay={i * 0.05}
            eligibility={eligibility?.items?.find((e) => e.menuItemId === item.id)}
            signedIn={Boolean(user)}
            onRate={(rating, comment) => handleRateItem(item, rating, comment)}
          />
        ))}
      </div>

   
      {/* offers */}
      {OFFERS[restaurant.id] && OFFERS[restaurant.id].length > 0 && (
        <div style={{ marginBottom: 32 }}>
          <h2 style={{ marginBottom: 24, fontFamily: "'Playfair Display', serif", fontSize: 24, fontWeight: 900 }}>Special Offers</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: 20 }}>
            {OFFERS[restaurant.id].map((offer, i) => {
              const savings = offer.originalPrice - offer.discountedPrice;
              const hasOptions = offer.options && Object.keys(offer.options).length > 0;
              const offerKey = `offer-${offer.id}`;
              const currentSelections = offerSelections[offerKey] || {};
              const allOptionsSelected = !hasOptions || Object.keys(offer.options).every(optKey => {
                const opt = offer.options[optKey];
                return !opt.required || currentSelections[optKey];
              });

              const handleAddOffer = () => {
                if (hasOptions && !allOptionsSelected) return;
                const offerItem = {
                  id: offer.id,
                  name: offer.name,
                  description: offer.description,
                  price: offer.discountedPrice,
                  category: "Offer",
                  image: offer.image,
                  isOffer: true,
                  originalPrice: offer.originalPrice,
                  discountedPrice: offer.discountedPrice,
                  items: offer.items,
                  selections: currentSelections
                };
                addToCart(restaurant.id, offerItem);
                setOfferSelections({ ...offerSelections, [offerKey]: {} });
              };

              return (
                <div
                  key={offer.id}
                  style={{
                    background: "var(--bg2)",
                    border: "1px solid var(--border)",
                    borderRadius: "var(--radius)",
                    overflow: "hidden",
                    transition: "all 0.2s",
                    animation: `fadeUp 0.4s ${0.3 + i * 0.05}s ease both`,
                  }}
                >
                  {/* Offer Image */}
                  <div style={{ position: "relative", height: 200, overflow: "hidden", background: "var(--bg3)" }}>
                    <img
                      src={offer.image}
                      alt={offer.name}
                      style={{ width: "100%", height: "100%", objectFit: "cover" }}
                      onError={(e) => {
                        e.target.style.display = "none";
                        e.target.parentElement.style.background = "var(--bg3)";
                      }}
                    />
                    <div style={{
                      position: "absolute",
                      top: 12,
                      right: 12,
                      background: "var(--amber)",
                      color: "#1a1200",
                      padding: "8px 12px",
                      borderRadius: 8,
                      fontWeight: 700,
                      fontSize: 14
                    }}>
                      Save {savings} EGP
                    </div>
                  </div>

                  {/* Content */}
                  <div style={{ padding: 20 }}>
                    <h4 style={{ fontSize: 16, fontWeight: 700, marginBottom: 6 }}>{offer.name}</h4>
                    <p style={{ fontSize: 13, color: "var(--text2)", marginBottom: 16, lineHeight: 1.5 }}>{offer.description}</p>

                    {/* Items Included */}
                    <div style={{ marginBottom: 16 }}>
                      <div style={{ fontSize: 12, color: "var(--text3)", marginBottom: 6, fontWeight: 600 }}>Items Included:</div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                        {offer.items.map((item, idx) => (
                          <span key={idx} style={{
                            fontSize: 12,
                            background: "var(--bg3)",
                            color: "var(--text2)",
                            padding: "4px 10px",
                            borderRadius: 6,
                            border: "1px solid var(--border)"
                          }}>
                            {item}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Pricing */}
                    <div style={{ marginBottom: 16, display: "flex", alignItems: "center", gap: 12 }}>
                      <span style={{
                        fontSize: 14,
                        color: "var(--text3)",
                        textDecoration: "line-through"
                      }}>
                        {offer.originalPrice} EGP
                      </span>
                      <span style={{
                        fontSize: 18,
                        fontWeight: 700,
                        color: "var(--amber)"
                      }}>
                        {offer.discountedPrice} EGP
                      </span>
                    </div>

                    {/* Options/Selections */}
                    {hasOptions && (
                      <div style={{ marginBottom: 16 }}>
                        {Object.entries(offer.options).map(([optKey, option]) => (
                          <div key={optKey} style={{ marginBottom: 12 }}>
                            <label style={{
                              display: "block",
                              fontSize: 12,
                              fontWeight: 600,
                              color: "var(--text)",
                              marginBottom: 6
                            }}>
                              {option.label} {option.required && "*"}
                            </label>
                            <select
                              value={currentSelections[optKey] || ""}
                              onChange={(e) => {
                                setOfferSelections({
                                  ...offerSelections,
                                  [offerKey]: { ...currentSelections, [optKey]: e.target.value }
                                });
                              }}
                              style={{
                                width: "100%",
                                padding: "8px 12px",
                                fontSize: 13,
                                border: "1px solid var(--border)",
                                borderRadius: 8,
                                background: "var(--bg3)",
                                color: "var(--text)",
                                cursor: "pointer",
                                fontFamily: "'DM Sans', sans-serif"
                              }}
                            >
                              <option value="">Select {option.label}</option>
                              {option.choices.map((choice, idx) => (
                                <option key={idx} value={choice}>{choice}</option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Add to Cart Button */}
                    <Btn
                      onClick={handleAddOffer}
                      disabled={hasOptions && !allOptionsSelected}
                      style={{
                        width: "100%",
                        opacity: hasOptions && !allOptionsSelected ? 0.5 : 1,
                        cursor: hasOptions && !allOptionsSelected ? "not-allowed" : "pointer"
                      }}
                    >
                      {hasOptions && !allOptionsSelected ? "Select options" : "Add to Cart"}
                    </Btn>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}


      {/* Reviews Section */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1.5fr", gap: 24, marginBottom: 32 }}>
        <div style={{ background: "var(--bg2)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", padding: 24 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 16, marginBottom: 18, alignItems: "center" }}>
            <div>
              <div style={{ fontSize: 13, color: "var(--text3)", marginBottom: 6 }}>Customer reviews</div>
              <div style={{ fontSize: 22, fontWeight: 700 }}>{displayRating} ⭐</div>
              <div style={{ color: "var(--text2)", fontSize: 13 }}>{reviews.length ? `${reviews.length} review${reviews.length > 1 ? "s" : ""}` : "No reviews yet"}</div>
            </div>
            <div style={{ display: "flex", gap: 4 }}>
              {[1, 2, 3, 4, 5].map(star => (
                <button key={star} onClick={() => setReviewRating(star)} style={{
                  border: "none", background: "transparent", cursor: "pointer", fontSize: 22,
                  color: star <= reviewRating ? "var(--amber)" : "var(--text3)",
                }}>
                  ★
                </button>
              ))}
            </div>
          </div>

          <textarea
            value={reviewText}
            onChange={e => setReviewText(e.target.value)}
            placeholder={user ? (userReview || eligibility?.alreadyReviewedRestaurant ? "You already reviewed this restaurant." : eligibility && !eligibility.canReviewRestaurant ? `Try ${eligibility.requiredDistinctItems} different items to unlock restaurant rating (${eligibility.distinctDeliveredItems}/${eligibility.requiredDistinctItems} tried)` : "Share your experience...") : "Sign in to leave a review"}
            rows={5}
            disabled={!!userReview || Boolean(eligibility && !eligibility.canReviewRestaurant)}
            style={{
              width: "100%", background: "var(--bg3)", border: "1px solid var(--border)", borderRadius: 14,
              padding: "14px 16px", color: "var(--text)", resize: "vertical", fontSize: 14,
            }}
          />
          {reviewError && <div style={{ marginTop: 12, color: "#f87171", fontSize: 13 }}>{reviewError}</div>}
          <Btn onClick={handleSubmitReview} size="sm" style={{ width: "100%", marginTop: 18 }} disabled={!!userReview || Boolean(eligibility && !eligibility.canReviewRestaurant)}>
            {user ? (userReview || eligibility?.alreadyReviewedRestaurant ? "Review Submitted ✓" : eligibility && !eligibility.canReviewRestaurant ? `🔒 Try ${eligibility.requiredDistinctItems} items to rate (${eligibility.distinctDeliveredItems}/${eligibility.requiredDistinctItems})` : "Submit Review") : "Sign in to review"}
          </Btn>
          {userReview && <div style={{ marginTop: 12, color: "var(--text2)", fontSize: 13 }}>You already posted a review as {user.name}.</div>}
        </div>

        <div style={{ background: "var(--bg2)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", padding: 24 }}>
          <h3 style={{ marginBottom: 18, fontFamily: "'Playfair Display', serif", fontSize: 20 }}>Recent reviews</h3>
          {reviews.length === 0 ? (
            <div style={{ color: "var(--text2)", fontSize: 14 }}>No reviews yet. Be the first to rate this restaurant.</div>
          ) : (
            reviews.slice().reverse().map(review => (
              <div key={review.id} style={{ marginBottom: 18, borderBottom: "1px solid var(--border)", paddingBottom: 16 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
                  <span style={{ fontWeight: 700 }}>{review.user}</span>
                  {review.verifiedPurchase && <span style={{ fontSize: 11, color: "var(--green)", border: "1px solid var(--green)", borderRadius: 999, padding: "1px 7px" }}>✓ Verified buyer</span>}
                  <span style={{ color: "var(--amber)" }}>{'★'.repeat(review.rating)}</span>
                </div>
                <div style={{ color: "var(--text2)", fontSize: 12, marginBottom: 10 }}>{review.date || (review.createdAt ? new Date(review.createdAt).toLocaleDateString() : '')}</div>
                <p style={{ margin: 0, color: "var(--text)", lineHeight: 1.6 }}>{review.text || review.comment}</p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function MenuItem({ item, qtyInCart, onAdd, delay, eligibility, signedIn, onRate }) {
  const [hovered, setHovered] = useState(false);
  const [stars, setStars] = useState(5);
  const [comment, setComment] = useState("");
  const [rateError, setRateError] = useState("");
  const [ratingBusy, setRatingBusy] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [selectedAddons, setSelectedAddons] = useState([]);
  const addonGroups = item.addonGroups ?? [];
  const toggleAddon = (group, option) => {
    setSelectedAddons(prev => {
      const inGroup = prev.filter(a => group.options.some(o => o.id === a.id));
      if (prev.some(a => a.id === option.id)) return prev.filter(a => a.id !== option.id);
      if (group.maxSelect === 1) return [...prev.filter(a => !inGroup.includes(a)), option];
      if (inGroup.length >= group.maxSelect) return prev;
      return [...prev, option];
    });
  };
  const addonsValid = addonGroups.every(g =>
    selectedAddons.filter(a => g.options.some(o => o.id === a.id)).length >= g.minSelect);
  const handleAdd = () => {
    if (addonGroups.length > 0 && !pickerOpen) { setPickerOpen(true); return; }
    if (!addonsValid) return;
    onAdd(selectedAddons);
    setPickerOpen(false);
    setSelectedAddons([]);
  };
  const submitRating = async () => {
    try {
      setRatingBusy(true); setRateError("");
      await onRate(stars, comment.trim());
      setComment("");
    } catch (e) { setRateError(e.message || "Could not submit rating."); }
    finally { setRatingBusy(false); }
  };
  return (
    <div onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)} style={{
      background: "var(--bg2)", border: `1px solid ${hovered ? "var(--amber)" : "var(--border)"}`,
      borderRadius: "var(--radius)", padding: "18px 20px",
      display: "flex", gap: 14, alignItems: "flex-start",
      transition: "all 0.2s", animation: `fadeUp 0.4s ${delay}s ease both`,
    }}>
      <span style={{ fontSize: 40, lineHeight: 1 }}>{item.image ? (
  <img
    src={resolveImage(item.image)}
    alt={item.name}
    style={{ width: 100, height: 100, objectFit: "cover", borderRadius: 8 }}
  />
) : (
  <span style={{ fontSize: 40 }}>{item.emoji}</span>
)}</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 4 }}>
          <h4 style={{ fontSize: 15, fontWeight: 600, lineHeight: 1.3 }}>{item.name}</h4>
          <span style={{ whiteSpace: "nowrap", marginLeft: 8, textAlign: "right" }}>
            {item.discountPercent > 0 && (
              <span style={{ display: "block", fontSize: 11, color: "var(--green)", fontWeight: 700 }}>-{item.discountPercent}%</span>
            )}
            <span style={{ color: "var(--amber)", fontWeight: 700, fontSize: 15 }}>{item.price} EGP</span>
            {item.originalPrice && (
              <span style={{ display: "block", fontSize: 11, color: "var(--text3)", textDecoration: "line-through" }}>{item.originalPrice} EGP</span>
            )}
          </span>
        </div>
        <p style={{ fontSize: 13, color: "var(--text3)", marginBottom: 8, lineHeight: 1.5 }}>{item.desc}</p>
        <div style={{ fontSize: 12, color: "var(--text2)", marginBottom: 10 }}>
          {item.ratingCount > 0 ? <>⭐ {item.rating} · {item.ratingCount} verified rating{item.ratingCount > 1 ? "s" : ""}</> : "No verified ratings yet"}
        </div>
        {eligibility?.myRating ? (
          <div style={{ fontSize: 12, color: "var(--green)", marginBottom: 10 }}>✓ You rated this {'★'.repeat(eligibility.myRating)} (verified buyer)</div>
        ) : eligibility?.canRate ? (
          <div style={{ marginBottom: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {[1,2,3,4,5].map(star => (
                <button key={star} onClick={() => setStars(star)} style={{ border: "none", background: "transparent", cursor: "pointer", fontSize: 18, padding: 0, color: star <= stars ? "var(--amber)" : "var(--text3)" }}>★</button>
              ))}
              <span style={{ fontSize: 11, color: "var(--green)" }}>✓ Verified buyer</span>
            </div>
            <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
              <input value={comment} onChange={e => setComment(e.target.value)} placeholder="Comment (optional)"
                style={{ flex: 1, minWidth: 0, background: "var(--bg3)", border: "1px solid var(--border)", borderRadius: 8, padding: "6px 10px", color: "var(--text)", fontSize: 12 }} />
              <Btn size="sm" onClick={submitRating} disabled={ratingBusy} style={{ padding: "6px 12px", fontSize: 12 }}>{ratingBusy ? "…" : "Rate"}</Btn>
            </div>
            {rateError && <div style={{ color: "#f87171", fontSize: 12, marginTop: 4 }}>{rateError}</div>}
          </div>
        ) : (
          <div style={{ fontSize: 12, color: "var(--text3)", marginBottom: 10 }}>🔒 {signedIn ? "Order & receive this item to rate it" : "Sign in and order this item to rate it"}</div>
        )}
        {pickerOpen && addonGroups.map(group => (
          <div key={group.id} style={{ marginBottom: 10 }}>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
              {group.name}{group.isRequired ? " *" : ""} <span style={{ color: "var(--text3)", fontWeight: 400 }}>(choose {group.minSelect === group.maxSelect ? group.maxSelect : `${group.minSelect}–${group.maxSelect}`})</span>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {group.options.map(option => {
                const active = selectedAddons.some(a => a.id === option.id);
                return (
                  <button key={option.id} onClick={() => toggleAddon(group, option)} style={{
                    padding: "5px 10px", borderRadius: 999, fontSize: 12, cursor: "pointer",
                    border: `1px solid ${active ? "var(--amber)" : "var(--border)"}`,
                    background: active ? "var(--amber-glow)" : "var(--bg3)",
                    color: active ? "var(--amber)" : "var(--text2)",
                  }}>{option.name}{option.priceDelta > 0 ? ` +${option.priceDelta}` : ""}</button>
                );
              })}
            </div>
          </div>
        ))}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <Badge color="var(--text3)" style={{ fontSize: 10 }}>{item.category}</Badge>
          <Btn size="sm" onClick={handleAdd} disabled={pickerOpen && !addonsValid} style={{ padding: "6px 14px", fontSize: 13 }}>
            {pickerOpen
              ? (addonsValid ? `Add · ${item.price + selectedAddons.reduce((sum, a) => sum + a.priceDelta, 0)} EGP` : "Choose required options")
              : (qtyInCart > 0 ? `+1 (${qtyInCart})` : "+ Add")}
          </Btn>
        </div>
      </div>
    </div>
  );
}

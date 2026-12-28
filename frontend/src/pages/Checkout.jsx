import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { useApp } from '../context/AppContext'
import { useCart } from '../context/CartContext'
import { useNotification } from '../context/NotificationContext'
import Btn from '../components/Button'
import { stripeEnabled, getStripe, createPaymentIntent, fetchPaymentMethods, initiatePaymob } from '../api/payments'

export default function Checkout() {
  const { placeOrder, user, authReady, promoCode, setPromoCode, discount, promoError, applyPromo, clearPromo } = useApp();
  const { cart, cartTotal, clearCart } = useCart();
  const { showSuccess, showError } = useNotification();
  const navigate = useNavigate();

  const discountedTotal = Math.max(cartTotal - discount, 0);
  const cardElementRef = useRef(null);
  const stripeRef = useRef(null);
  const elementsRef = useRef(null);
  const [stripeReady, setStripeReady] = useState(false);
  const [methods, setMethods] = useState(null);
  const [fawryCode, setFawryCode] = useState(null);
  useEffect(() => { fetchPaymentMethods().then(setMethods).catch(() => setMethods(null)); }, []);
  const paymob = methods?.paymob ?? { card: false, wallet: false, fawry: false };

  const handleApplyPromo = async () => {
    try {
      await applyPromo(cartTotal);
    } catch (err) {
      // Error state is handled in AppContext
    }
  };

  const { register, handleSubmit, formState: { errors, isSubmitting }, setValue, watch } = useForm({
    defaultValues: {
      fullName: user?.name || '',
      address: '',
      city: '',
      phone: '',
      paymentMethod: 'card',
      cardNumber: '',
      expiry: '',
      cvv: '',
      walletType: '',
      walletPhone: ''
    }
  });

  const selectedPaymentMethod = watch('paymentMethod');

  useEffect(() => {
    if (!stripeEnabled || selectedPaymentMethod !== 'card') return undefined;
    let cancelled = false;
    getStripe().then((stripe) => {
      if (cancelled || !stripe || !cardElementRef.current) return;
      stripeRef.current = stripe;
      const elements = stripe.elements();
      elementsRef.current = elements;
      const card = elements.create('card', { hidePostalCode: true });
      card.mount(cardElementRef.current);
      setStripeReady(true);
    });
    return () => { cancelled = true; };
  }, [selectedPaymentMethod]);

  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      navigate('/auth');
      return;
    }
    if (cart.length === 0) {
      navigate('/cart');
    }
    // Set the user's name if available
    if (user?.name) {
      setValue('fullName', user.name);
    }
  }, [user, authReady, cart, navigate, setValue]);

  const onSubmit = async (data) => {
    try {
      const paymentInfo = {
        paymentMethod: data.paymentMethod,
      };

      if (data.paymentMethod === 'card') {
        paymentInfo.cardNumber = data.cardNumber.replace(/\s+/g, '').slice(-4);
      } else if (data.paymentMethod === 'wallet') {
        paymentInfo.walletType = data.walletType;
      }

      const createdOrder = await placeOrder(cart, discountedTotal, {
        fullName: data.fullName,
        address: data.address,
        city: data.city,
        phone: data.phone,
        ...paymentInfo
      });

      if (createdOrder?.id && paymob[data.paymentMethod]) {
        // Paymob: card/wallet redirect to the hosted page; Fawry shows a code.
        // The order is marked paid only by Paymob's verified callback.
        try {
          const result = await initiatePaymob(createdOrder.id, data.walletPhone || data.phone);
          clearCart();
          if (result.referenceCode) {
            setFawryCode(result.referenceCode);
            showSuccess('Order placed — pay with your Fawry code ✅');
            return;
          }
          showSuccess('Redirecting to secure payment…');
          window.location.href = result.redirectUrl;
          return;
        } catch (error) {
          showError(`Could not start payment: ${error.message}. Your order is saved — retry from My Orders.`);
          clearCart();
          navigate('/orders');
          return;
        }
      }

      if (stripeEnabled && data.paymentMethod === 'card' && createdOrder?.id) {
        // Order exists as payment-pending; confirm the card with Stripe.
        // The webhook marks it paid server-side — the browser never decides.
        const { clientSecret } = await createPaymentIntent(createdOrder.id);
        const card = elementsRef.current?.getElement('card');
        const { error } = await stripeRef.current.confirmCardPayment(clientSecret, {
          payment_method: { card, billing_details: { name: data.fullName } },
        });
        if (error) {
          showError(`Payment failed: ${error.message}. Your order is saved — retry payment from My Orders.`);
          clearCart();
          navigate('/orders');
          return;
        }
        showSuccess('Payment successful ✅');
      }

      clearCart(); // Clear cart after successful order
      showSuccess('Order confirmed ✅');
      navigate('/orders');
    } catch (error) {
      // Error is handled by the placeOrder function
    }
  };

  return (
    <div style={{ maxWidth: 800, margin: '0 auto', padding: '40px 24px', animation: 'fadeUp 0.5s ease' }}>
      <h1 style={{ fontFamily: "'Playfair Display', serif", fontSize: 32, marginBottom: 24 }}>Checkout</h1>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 360px', gap: 24 }}>
        <div style={{ background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: 24 }}>
          <form onSubmit={handleSubmit(onSubmit)}>
            <h2 style={{ marginBottom: 18, fontFamily: "'Playfair Display', serif", fontSize: 20 }}>Shipping Details</h2>
            <div style={{ display: 'grid', gap: 14 }}>
              <div>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: 'var(--text2)' }}>
                  Full Name
                  <input {...register("fullName", { required: "Full name is required" })} placeholder="Your full name" style={inputStyle} />
                </label>
                {errors.fullName && <span style={{ color: "var(--red)", fontSize: 12, marginTop: 4 }}>{errors.fullName.message}</span>}
              </div>
              <div>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: 'var(--text2)' }}>
                  Address
                  <input {...register("address", { required: "Address is required" })} placeholder="Street address" style={inputStyle} />
                </label>
                {errors.address && <span style={{ color: "var(--red)", fontSize: 12, marginTop: 4 }}>{errors.address.message}</span>}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                <div>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: 'var(--text2)' }}>
                    City
                    <input {...register("city", { required: "City is required" })} placeholder="City" style={inputStyle} />
                  </label>
                  {errors.city && <span style={{ color: "var(--red)", fontSize: 12, marginTop: 4 }}>{errors.city.message}</span>}
                </div>
                
              </div>
              <div>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: 'var(--text2)' }}>
                  Phone
                  <input {...register("phone", {
                    required: "Phone number is required",
                    pattern: {
                      value: /^[+]?[1-9][\d]{0,15}$/,
                      message: "Please enter a valid phone number"
                    }
                  })} placeholder="Phone number" style={inputStyle} />
                </label>
                {errors.phone && <span style={{ color: "var(--red)", fontSize: 12, marginTop: 4 }}>{errors.phone.message}</span>}
              </div>
            </div>

            <h2 style={{ margin: '32px 0 18px', fontFamily: "'Playfair Display', serif", fontSize: 20 }}>Payment Method</h2>
            <div style={{ display: 'grid', gap: 12 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="radio" {...register("paymentMethod")} value="card" />
                <span>Credit/Debit Card{paymob.card ? ' (incl. Meeza, via Paymob)' : ''}</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="radio" {...register("paymentMethod")} value="cash" />
                <span>Cash on Delivery</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="radio" {...register("paymentMethod")} value="wallet" />
                <span>Mobile Wallet — Vodafone Cash / Orange Cash / e&amp; money{paymob.wallet ? ' (via Paymob)' : ''}</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="radio" {...register("paymentMethod")} value="fawry" />
                <span>Fawry — pay cash with a reference code{paymob.fawry ? '' : ' (not configured yet)'}</span>
              </label>
            </div>

            {selectedPaymentMethod === 'wallet' && (
              <div style={{ marginTop: 16 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: 'var(--text2)' }}>
                  Wallet number (Vodafone Cash etc.)
                  <input {...register("walletPhone")} placeholder="01012345678" style={inputStyle} />
                </label>
                <p style={{ color: 'var(--text3)', fontSize: 12, marginTop: 8 }}>You will be redirected to confirm the payment from your wallet.</p>
              </div>
            )}
            {selectedPaymentMethod === 'fawry' && (
              <p style={{ color: 'var(--text3)', fontSize: 12, marginTop: 16 }}>After placing the order you get a Fawry reference code — pay it at any Fawry outlet and your order is confirmed automatically.</p>
            )}
            {fawryCode && (
              <div style={{ marginTop: 20, padding: 16, borderRadius: 12, border: '1px solid var(--amber)', background: 'var(--amber-glow)', textAlign: 'center' }}>
                <div style={{ fontSize: 13, color: 'var(--text2)' }}>Your Fawry payment code</div>
                <div style={{ fontSize: 30, fontWeight: 800, letterSpacing: '0.12em', margin: '6px 0' }}>{fawryCode}</div>
                <div style={{ fontSize: 12, color: 'var(--text3)' }}>Pay at any Fawry outlet. The order confirms once payment arrives.</div>
                <Btn style={{ marginTop: 12 }} onClick={() => navigate('/orders')}>Go to My Orders</Btn>
              </div>
            )}
            {selectedPaymentMethod === 'card' && stripeEnabled && !paymob.card && (
              <>
                <h2 style={{ margin: '32px 0 18px', fontFamily: "'Playfair Display', serif", fontSize: 20 }}>Card Payment</h2>
                <div ref={cardElementRef} style={{ ...inputStyle, padding: '14px 12px' }} />
                <p style={{ color: 'var(--text3)', fontSize: 12, marginTop: 8 }}>Secured by Stripe. Test card: 4242 4242 4242 4242, any future expiry, any CVC.</p>
              </>
            )}
            {selectedPaymentMethod === 'card' && !stripeEnabled && !paymob.card && (
              <>
                <h2 style={{ margin: '32px 0 18px', fontFamily: "'Playfair Display', serif", fontSize: 20 }}>Payment Info</h2>
                <div style={{ display: 'grid', gap: 14 }}>
                  <div>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: 'var(--text2)' }}>
                      Card Number
                      <input {...register("cardNumber", {
                        required: selectedPaymentMethod === 'card' ? "Card number is required" : false,
                        pattern: selectedPaymentMethod === 'card' ? {
                          value: /^[\d\s]{13,19}$/,
                          message: "Please enter a valid card number"
                        } : undefined
                      })} placeholder="1234 5678 9012 3456" style={inputStyle} />
                    </label>
                    {errors.cardNumber && <span style={{ color: "var(--red)", fontSize: 12, marginTop: 4 }}>{errors.cardNumber.message}</span>}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                    <div>
                      <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: 'var(--text2)' }}>
                        Expiry
                        <input {...register("expiry", {
                          required: selectedPaymentMethod === 'card' ? "Expiry date is required" : false,
                          pattern: selectedPaymentMethod === 'card' ? {
                            value: /^(0[1-9]|1[0-2])\/\d{2}$/,
                            message: "Please enter MM/YY format"
                          } : undefined
                        })} placeholder="MM/YY" style={inputStyle} />
                      </label>
                      {errors.expiry && <span style={{ color: "var(--red)", fontSize: 12, marginTop: 4 }}>{errors.expiry.message}</span>}
                    </div>
                    <div>
                      <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: 'var(--text2)' }}>
                        CVV
                        <input {...register("cvv", {
                          required: selectedPaymentMethod === 'card' ? "CVV is required" : false,
                          pattern: selectedPaymentMethod === 'card' ? {
                            value: /^\d{3,4}$/,
                            message: "CVV must be 3-4 digits"
                          } : undefined
                        })} placeholder="123" style={inputStyle} />
                      </label>
                      {errors.cvv && <span style={{ color: "var(--red)", fontSize: 12, marginTop: 4 }}>{errors.cvv.message}</span>}
                    </div>
                  </div>
                </div>
              </>
            )}

            {selectedPaymentMethod === 'wallet' && (
              <>
                <h2 style={{ margin: '32px 0 18px', fontFamily: "'Playfair Display', serif", fontSize: 20 }}>Digital Wallet</h2>
                <div style={{ display: 'grid', gap: 14 }}>
                  <div>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: 'var(--text2)' }}>
                      Select Wallet
                      <select {...register("walletType", { required: selectedPaymentMethod === 'wallet' ? "Please select a wallet" : false })} style={inputStyle}>
                        <option value="">Choose a digital wallet</option>
                        <option value="paypal">PayPal</option>
                        <option value="google-pay">Google Pay</option>
                        <option value="apple-pay">Apple Pay</option>
                        <option value="venmo">Venmo</option>
                      </select>
                    </label>
                    {errors.walletType && <span style={{ color: "var(--red)", fontSize: 12, marginTop: 4 }}>{errors.walletType.message}</span>}
                  </div>
                </div>
              </>
            )}

            <Btn type="submit" disabled={isSubmitting} size="lg" style={{ width: "100%", marginTop: 24 }}>
              {isSubmitting ? "Placing Order..." : `Place Order - EGP ${discountedTotal}`}
            </Btn>
          </form>
        </div>

        <div style={{ background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: 24 }}>
          <h2 style={{ marginBottom: 18, fontFamily: "'Playfair Display', serif", fontSize: 20 }}>Order Summary</h2>
          <div style={{ display: 'grid', gap: 12 }}>
            {cart.map(item => (
              <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
                <span>{item.name} ×{item.qty}</span>
                <span style={{ color: 'var(--amber)', fontWeight: 700 }}>{item.price * item.qty} EGP</span>
              </div>
            ))}
          </div>

          <div style={{ margin: '24px 0', display: 'grid', gap: 10 }}>
            <label style={{ display: 'grid', gap: 8, fontSize: 14, color: 'var(--text2)' }}>
              Promo code
              <div style={{ display: 'flex', gap: 10 }}>
                <input
                  value={promoCode}
                  onChange={e => setPromoCode(e.target.value)}
                  placeholder="Enter promo code"
                  style={{ ...inputStyle, flex: 1 }}
                />
                <button
                  type="button"
                  onClick={handleApplyPromo}
                  style={{ padding: '12px 16px', borderRadius: 10, border: 'none', background: 'var(--amber)', color: '#111', cursor: 'pointer' }}
                  disabled={!promoCode || cart.length === 0}
                >
                  Apply
                </button>
                {discount > 0 && (
                  <button
                    type="button"
                    onClick={clearPromo}
                    style={{ padding: '12px 16px', borderRadius: 10, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text)', cursor: 'pointer' }}
                  >
                    Remove
                  </button>
                )}
              </div>
            </label>
            {promoError && <div style={{ color: 'var(--red)', fontSize: 13 }}>{promoError}</div>}
            {discount > 0 && (
              <div style={{ color: 'var(--success)', fontSize: 14 }}>
                Promo applied! You saved {discount} EGP.
              </div>
            )}
          </div>

          <div style={{ height: 1, background: 'var(--border)', margin: '22px 0' }} />
          <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, marginBottom: 6 }}>
            <span>Subtotal</span>
            <span>{cartTotal} EGP</span>
          </div>
          {discount > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, marginBottom: 6, color: 'var(--success)' }}>
              <span>Discount</span>
              <span>-{discount} EGP</span>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, marginBottom: 6, fontSize: 18 }}>
            <span>Total</span>
            <span style={{ color: 'var(--amber)' }}>{discountedTotal} EGP</span>
          </div>
          <div style={{ color: 'var(--text2)', fontSize: 14 }}>Delivery fee is free for your order.</div>
        </div>
      </div>
    </div>
  )
}

const inputStyle = {
  width: '100%',
  background: 'var(--bg3)',
  border: '1px solid var(--border)',
  borderRadius: 10,
  padding: '12px 14px',
  color: 'var(--text)',
  outline: 'none',
  fontSize: 14,
}

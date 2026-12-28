import { createContext, useContext, useState } from 'react'
import { RESTAURANTS } from '../data/restaurants'

const CartCtx = createContext()

export function CartProvider({ children }) {
  const [cart, setCart] = useState([]);

  const addToCart = (restaurantId, item, selectedAddons = [], restaurantName) => {
    const rest = RESTAURANTS.find(r => r.id === restaurantId);
    if (cart.length > 0 && cart[0].restaurantId !== restaurantId) {
      if (!window.confirm("Replace your current cart from another restaurant?")) return;
      setCart([]);
    }
    const addonOptionIds = selectedAddons.map(a => a.id).sort();
    const cartKey = `${item.id}|${addonOptionIds.join(',')}`;
    const unitPrice = item.price + selectedAddons.reduce((sum, a) => sum + (a.priceDelta || 0), 0);
    setCart(prev => {
      const existing = prev.find(c => (c.cartKey ?? c.id) === cartKey);
      if (existing) return prev.map(c => (c.cartKey ?? c.id) === cartKey ? { ...c, qty: c.qty + 1 } : c);
      return [...prev, {
        ...item,
        price: unitPrice,
        cartKey,
        addonOptionIds,
        addonNames: selectedAddons.map(a => a.name),
        restaurantId,
        restaurantName: restaurantName ?? rest?.name ?? item.restaurantName,
        qty: 1,
      }];
    });
  };

  const removeFromCart = (itemId) => setCart(prev => prev.filter(c => (c.cartKey ?? c.id) !== itemId));
  const updateQty = (itemId, delta) => setCart(prev =>
    prev.map(c => (c.cartKey ?? c.id) === itemId ? { ...c, qty: Math.max(1, c.qty + delta) } : c)
  );

  const clearCart = () => setCart([]);

  const cartTotal = cart.reduce((s, c) => s + c.price * c.qty, 0);
  const cartCount = cart.reduce((s, c) => s + c.qty, 0);

  return (
    <CartCtx.Provider value={{
      cart, addToCart, removeFromCart, updateQty, clearCart, cartTotal, cartCount
    }}>
      {children}
    </CartCtx.Provider>
  );
}

export const useCart = () => useContext(CartCtx)
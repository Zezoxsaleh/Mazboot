import { useApp } from '../context/AppContext'
import { useState, useEffect } from 'react'
import { getAllOrders, updateOrderStatus } from '../api/orders'
import { fetchRestaurants } from '../api/restaurants'
import { addMenuItem, updateMenuItem, deleteMenuItem, createOffer, updateOffer, deleteOffer, getMonthlyReport, listAddonGroups, createAddonGroup, deleteAddonGroup, uploadImage, updateRestaurant, listPlans, getSubscription, subscribe, cancelSubscription, listRestaurantRiders, assignRestaurantRider, removeRestaurantRider, getInsights } from '../api/owner'
import { resolveImage } from '../api/config'
import  Btn  from '../components/Button'
import  Badge  from '../components/Badge'
import  Input  from '../components/Input'
import { useNavigate } from "react-router-dom";

export default function Owner() {
  const { role, showToast } = useApp();
  const [restaurants, setRestaurants] = useState([]);
  const [selectedRestaurant, setSelectedRestaurant] = useState(null);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Menu management state
  const [menuItems, setMenuItems] = useState([]);
  const [showAddItemForm, setShowAddItemForm] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [itemForm, setItemForm] = useState({
    name: '', price: '', category: '', desc: '', emoji: '🍽️', image: '', discountPercent: 0, addonGroupIds: []
  });
  const [addonGroups, setAddonGroups] = useState([]);
  const [groupForm, setGroupForm] = useState({ name: '', isRequired: false, minSelect: 0, maxSelect: 1, options: '' });
  const [identity, setIdentity] = useState(null);
  const [plans, setPlans] = useState([]);
  const [subscription, setSubscription] = useState(null);
  const [restaurantRiders, setRestaurantRiders] = useState({ limit: null, riders: [] });
  const [riderEmail, setRiderEmail] = useState('');
  const [insights, setInsights] = useState(null);

  // Orders state
  const [allOrders, setAllOrders] = useState([]);
  const [filteredOrders, setFilteredOrders] = useState([]);

  // Offers state
  const [offers, setOffers] = useState([]);
  const [showAddOfferForm, setShowAddOfferForm] = useState(false);
  const [editingOffer, setEditingOffer] = useState(null);
  const [offerForm, setOfferForm] = useState({
    name: '', description: '', originalPrice: '', discountedPrice: '', items: ''
  });

  // Reports state
  const [report, setReport] = useState(null);
  const [reportMonth, setReportMonth] = useState(new Date().getMonth() + 1);
  const [reportYear, setReportYear] = useState(new Date().getFullYear());

  useEffect(() => {
    const loadData = async () => {
      try {
        const data = await fetchRestaurants();
        setRestaurants(data);
        // Auto-select first restaurant for demo
        if (data.length > 0) {
          setSelectedRestaurant(data[0]);
          setMenuItems(data[0].items);
        }
      } catch (error) {
        console.error('Failed to load data:', error);
        setError(error.message || 'Failed to load data.');
      } finally {
        setLoading(false);
      }
    };
    loadData();
  }, []);

  useEffect(() => {
    if (selectedRestaurant) {
      setMenuItems(selectedRestaurant.items);
      loadOrders();
      loadOffers();
      listAddonGroups(selectedRestaurant.id).then(setAddonGroups).catch(() => setAddonGroups([]));
      listPlans().then(setPlans).catch(() => setPlans([]));
      getSubscription(selectedRestaurant.id).then(setSubscription).catch(() => setSubscription(null));
      listRestaurantRiders(selectedRestaurant.id).then(setRestaurantRiders).catch(() => {});
      getInsights(selectedRestaurant.id).then(setInsights).catch(() => setInsights(null));
      setIdentity({
        name: selectedRestaurant.name ?? '',
        description: selectedRestaurant.description ?? '',
        area: selectedRestaurant.area ?? '',
        image: selectedRestaurant.image ?? '',
        logo: selectedRestaurant.logo ?? '',
        deliveryMode: selectedRestaurant.deliveryMode ?? 'hybrid',
        deliveryFee: selectedRestaurant.deliveryFee ?? 25,
        minOrder: selectedRestaurant.minOrder ?? 0,
        deliveryTimeMin: selectedRestaurant.deliveryTime?.min ?? 20,
        deliveryTimeMax: selectedRestaurant.deliveryTime?.max ?? 35,
      });
    }
  }, [selectedRestaurant]);

  const loadOrders = async () => {
    try {
      const orders = await getAllOrders();
      const restaurantOrders = orders.filter(order => order.restaurantId === selectedRestaurant.id);
      setAllOrders(restaurantOrders);
      setFilteredOrders(restaurantOrders);
    } catch (error) {
      console.error('Failed to load orders:', error);
    }
  };

  const loadOffers = () => {
    // Load offers from OFFERS data (this would be from API in real app)
    const restaurantOffers = window.OFFERS?.[selectedRestaurant.id] || [];
    setOffers(restaurantOffers);
  };

  const handleRestaurantChange = (restaurant) => {
    setSelectedRestaurant(restaurant);
  };

  const handleUpload = async (file, apply) => {
    if (!file) return;
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const { url } = await uploadImage(dataUrl);
      apply(url);
      showToast('Image uploaded', 'success');
    } catch (error) { showToast(error.message, 'error'); }
  };

  const handleSaveIdentity = async () => {
    try {
      const updated = await updateRestaurant(selectedRestaurant.id, {
        ...identity,
        deliveryFee: Number(identity.deliveryFee) || 0,
        minOrder: Number(identity.minOrder) || 0,
        deliveryTimeMin: Number(identity.deliveryTimeMin) || 20,
        deliveryTimeMax: Number(identity.deliveryTimeMax) || 35,
      });
      setSelectedRestaurant({ ...selectedRestaurant, ...identity, ...updated });
      showToast('Restaurant identity saved', 'success');
    } catch (error) { showToast(error.message, 'error'); }
  };

  const handleCreateGroup = async () => {
    const options = groupForm.options.split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [name, price] = line.split(':');
      return { name: name.trim(), priceDelta: Number(price) || 0 };
    });
    if (!groupForm.name || options.length === 0) {
      showToast('Group name and at least one option (Name:price per line) are required', 'error');
      return;
    }
    try {
      const created = await createAddonGroup(selectedRestaurant.id, {
        name: groupForm.name,
        isRequired: groupForm.isRequired,
        minSelect: Number(groupForm.minSelect) || 0,
        maxSelect: Number(groupForm.maxSelect) || 1,
        options,
      });
      setAddonGroups([...addonGroups, created]);
      setGroupForm({ name: '', isRequired: false, minSelect: 0, maxSelect: 1, options: '' });
      showToast('Add-on group created', 'success');
    } catch (error) { showToast(error.message, 'error'); }
  };

  // Menu Item Handlers
  const handleAddItem = async () => {
    if (!itemForm.name || !itemForm.price || !itemForm.category) {
      showToast('Please fill in all required fields', 'error');
      return;
    }

    try {
      const newItem = await addMenuItem(selectedRestaurant.id, { ...itemForm, price: Number(itemForm.price), discountPercent: Number(itemForm.discountPercent) || 0 });
      setMenuItems([...menuItems, newItem]);
      setItemForm({ name: '', price: '', category: '', desc: '', emoji: '🍽️', image: '', discountPercent: 0, addonGroupIds: [] });
      setShowAddItemForm(false);
      showToast('Menu item added successfully!', 'success');
    } catch (error) {
      showToast(error.message, 'error');
    }
  };

  const handleEditItem = (item) => {
    setEditingItem(item);
    setItemForm({
      name: item.name,
      price: (item.originalPrice ?? item.price).toString(),
      category: item.category,
      desc: item.desc || '',
      emoji: item.emoji || '🍽️',
      image: item.image || '',
      discountPercent: item.discountPercent ?? 0,
      addonGroupIds: (item.addonGroups ?? []).map(g => g.id),
    });
  };

  const handleUpdateItem = async () => {
    try {
      const updatedItem = await updateMenuItem(selectedRestaurant.id, editingItem.id, { ...itemForm, price: Number(itemForm.price), discountPercent: Number(itemForm.discountPercent) || 0 });
      setMenuItems(menuItems.map(item => item.id === editingItem.id ? updatedItem : item));
      setEditingItem(null);
      setItemForm({ name: '', price: '', category: '', desc: '', emoji: '🍽️', image: '', discountPercent: 0, addonGroupIds: [] });
      showToast('Menu item updated successfully!', 'success');
    } catch (error) {
      showToast(error.message, 'error');
    }
  };

  const handleDeleteItem = async (itemId) => {
    if (!window.confirm('Are you sure you want to delete this menu item?')) return;

    try {
      await deleteMenuItem(selectedRestaurant.id, itemId);
      setMenuItems(menuItems.filter(item => item.id !== itemId));
      showToast('Menu item deleted successfully!', 'success');
    } catch (error) {
      showToast(error.message, 'error');
    }
  };

  // Order Handlers
  const handleStatusChange = async (orderId, newStatus) => {
    try {
      await updateOrderStatus(orderId, newStatus);
      await loadOrders();
      showToast('Order status updated!', 'success');
    } catch (error) {
      showToast(error.message, 'error');
    }
  };

  // Offer Handlers
  const handleAddOffer = async () => {
    if (!offerForm.name || !offerForm.originalPrice || !offerForm.discountedPrice) {
      showToast('Please fill in all required fields', 'error');
      return;
    }

    try {
      const newOffer = await createOffer(selectedRestaurant.id, {
        ...offerForm,
        items: offerForm.items.split(',').map(item => item.trim())
      });
      setOffers([...offers, newOffer]);
      setOfferForm({ name: '', description: '', originalPrice: '', discountedPrice: '', items: '' });
      setShowAddOfferForm(false);
      showToast('Offer created successfully!', 'success');
    } catch (error) {
      showToast(error.message, 'error');
    }
  };

  const handleEditOffer = (offer) => {
    setEditingOffer(offer);
    setOfferForm({
      name: offer.name,
      description: offer.description || '',
      originalPrice: offer.originalPrice.toString(),
      discountedPrice: offer.discountedPrice.toString(),
      items: offer.items.join(', ')
    });
  };

  const handleUpdateOffer = async () => {
    try {
      const updatedOffer = await updateOffer(selectedRestaurant.id, editingOffer.id, {
        ...offerForm,
        items: offerForm.items.split(',').map(item => item.trim())
      });
      setOffers(offers.map(offer => offer.id === editingOffer.id ? updatedOffer : offer));
      setEditingOffer(null);
      setOfferForm({ name: '', description: '', originalPrice: '', discountedPrice: '', items: '' });
      showToast('Offer updated successfully!', 'success');
    } catch (error) {
      showToast(error.message, 'error');
    }
  };

  const handleDeleteOffer = async (offerId) => {
    if (!window.confirm('Are you sure you want to delete this offer?')) return;

    try {
      await deleteOffer(selectedRestaurant.id, offerId);
      setOffers(offers.filter(offer => offer.id !== offerId));
      showToast('Offer deleted successfully!', 'success');
    } catch (error) {
      showToast(error.message, 'error');
    }
  };

  // Report Handler
  const generateReport = async () => {
    try {
      const reportData = await getMonthlyReport(selectedRestaurant.id, reportYear, reportMonth);
      setReport(reportData);
    } catch (error) {
      showToast(error.message, 'error');
    }
  };

  if (role !== "owner") return <AccessDenied />;

  if (loading) return <div style={{ textAlign: "center", padding: "40px" }}>Loading restaurant data...</div>;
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
      <h2 style={{ color: "var(--red)", marginBottom: 12 }}>Error Loading Data</h2>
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

  const tabs = [
    { id: 'dashboard', label: 'Dashboard', icon: '📊' },
    { id: 'menu', label: 'Menu Management', icon: '🍽️' },
    { id: 'orders', label: 'Order Management', icon: '📦' },
    { id: 'offers', label: 'Special Offers', icon: '🎉' },
    { id: 'builder', label: 'Builder & Identity', icon: '🛠️' },
    { id: 'growth', label: 'Subscription & Riders', icon: '🚀' },
    { id: 'reports', label: 'Reports', icon: '📈' }
  ];

  return (
    <div style={{ maxWidth: 1200, margin: "0 auto", padding: "40px 24px" }}>
      {/* Header */}
      <div style={{ marginBottom: 40 }}>
        <h1 style={{ fontFamily: "'Playfair Display', serif", fontSize: 32, marginBottom: 16 }}>
          Restaurant Administrator
        </h1>

        {/* Restaurant Selector */}
        <div style={{ marginBottom: 24 }}>
          <label style={{ fontSize: 14, color: "var(--text2)", marginBottom: 8, display: "block" }}>
            Select Restaurant:
          </label>
          <select
            value={selectedRestaurant?.id || ''}
            onChange={(e) => {
              const restaurant = restaurants.find(r => r.id === e.target.value);
              handleRestaurantChange(restaurant);
            }}
            style={{
              padding: "8px 12px",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              background: "var(--bg2)",
              color: "var(--text)",
              minWidth: 200
            }}
          >
            {restaurants.map(restaurant => (
              <option key={restaurant.id} value={restaurant.id}>
                {restaurant.name}
              </option>
            ))}
          </select>
        </div>

        {/* Current Restaurant Info */}
        {selectedRestaurant && (
          <div style={{
            background: "var(--bg2)",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius)",
            padding: "20px",
            display: "flex",
            alignItems: "center",
            gap: 16
          }}>
            <img
              src={resolveImage(selectedRestaurant.logo || selectedRestaurant.image)}
              alt={selectedRestaurant.name}
              style={{ width: 60, height: 60, borderRadius: "var(--radius)", objectFit: "cover" }}
            />
            <div>
              <h2 style={{ fontFamily: "'Playfair Display', serif", fontSize: 24, margin: 0 }}>
                {selectedRestaurant.name}
              </h2>
              <div style={{ display: "flex", gap: 10, marginTop: 6 }}>
                <Badge color="var(--green)">⭐ {selectedRestaurant.rating}</Badge>
                <Badge color={selectedRestaurant.isOpen ? "var(--green)" : "var(--text3)"}>
                  {selectedRestaurant.isOpen ? "Open" : "Closed"}
                </Badge>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Tabs */}
      <div style={{ display: "flex", gap: 4, marginBottom: 32, borderBottom: "1px solid var(--border)", paddingBottom: 16 }}>
        {tabs.map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            style={{
              padding: "12px 20px",
              border: "none",
              borderRadius: "var(--radius)",
              background: activeTab === tab.id ? "var(--amber)" : "var(--bg2)",
              color: activeTab === tab.id ? "#1a1200" : "var(--text)",
              cursor: "pointer",
              fontWeight: 500,
              display: "flex",
              alignItems: "center",
              gap: 8
            }}
          >
            <span>{tab.icon}</span>
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {activeTab === 'dashboard' && (
        <DashboardTab
          selectedRestaurant={selectedRestaurant}
          allOrders={allOrders}
          menuItems={menuItems}
          offers={offers}
        />
      )}

      {activeTab === 'menu' && (
        <MenuTab
          menuItems={menuItems}
          showAddItemForm={showAddItemForm}
          setShowAddItemForm={setShowAddItemForm}
          editingItem={editingItem}
          setEditingItem={setEditingItem}
          itemForm={itemForm}
          setItemForm={setItemForm}
          handleAddItem={handleAddItem}
          handleEditItem={handleEditItem}
          handleUpdateItem={handleUpdateItem}
          handleDeleteItem={handleDeleteItem}
          addonGroups={addonGroups}
          handleUpload={handleUpload}
        />
      )}

      {activeTab === 'builder' && identity && (
        <BuilderTab
          identity={identity}
          setIdentity={setIdentity}
          handleSaveIdentity={handleSaveIdentity}
          handleUpload={handleUpload}
          addonGroups={addonGroups}
          groupForm={groupForm}
          setGroupForm={setGroupForm}
          handleCreateGroup={handleCreateGroup}
          onDeleteGroup={async (groupId) => {
            try {
              await deleteAddonGroup(selectedRestaurant.id, groupId);
              setAddonGroups(addonGroups.filter(g => g.id !== groupId));
            } catch (error) { showToast(error.message, 'error'); }
          }}
        />
      )}

      {activeTab === 'orders' && (
        <OrdersTab
          filteredOrders={filteredOrders}
          handleStatusChange={handleStatusChange}
        />
      )}

      {activeTab === 'offers' && (
        <OffersTab
          offers={offers}
          showAddOfferForm={showAddOfferForm}
          setShowAddOfferForm={setShowAddOfferForm}
          editingOffer={editingOffer}
          setEditingOffer={setEditingOffer}
          offerForm={offerForm}
          setOfferForm={setOfferForm}
          handleAddOffer={handleAddOffer}
          handleEditOffer={handleEditOffer}
          handleUpdateOffer={handleUpdateOffer}
          handleDeleteOffer={handleDeleteOffer}
        />
      )}

      {activeTab === 'growth' && (
        <GrowthTab
          plans={plans}
          subscription={subscription}
          restaurantRiders={restaurantRiders}
          riderEmail={riderEmail}
          setRiderEmail={setRiderEmail}
          onSubscribe={async (planId) => {
            try {
              setSubscription(await subscribe(selectedRestaurant.id, planId));
              setRestaurantRiders(await listRestaurantRiders(selectedRestaurant.id));
              showToast('Subscription updated', 'success');
            } catch (error) { showToast(error.message, 'error'); }
          }}
          onCancel={async () => {
            try {
              setSubscription(await cancelSubscription(selectedRestaurant.id));
              showToast('Subscription cancelled', 'success');
            } catch (error) { showToast(error.message, 'error'); }
          }}
          onAssignRider={async () => {
            try {
              setRestaurantRiders(await assignRestaurantRider(selectedRestaurant.id, riderEmail.trim()));
              setRiderEmail('');
              showToast('Rider added to your fleet', 'success');
            } catch (error) { showToast(error.message, 'error'); }
          }}
          onRemoveRider={async (userId) => {
            try {
              setRestaurantRiders(await removeRestaurantRider(selectedRestaurant.id, userId));
            } catch (error) { showToast(error.message, 'error'); }
          }}
        />
      )}

      {activeTab === 'reports' && (
        <ReportsTab
          insights={insights}
          report={report}
          reportMonth={reportMonth}
          setReportMonth={setReportMonth}
          reportYear={reportYear}
          setReportYear={setReportYear}
          generateReport={generateReport}
        />
      )}
    </div>
  );
}

// Dashboard Tab Component
function DashboardTab({ selectedRestaurant, allOrders, menuItems, offers }) {
  const todayOrders = allOrders.filter(order => {
    const orderDate = new Date(order.createdAt);
    const today = new Date();
    return orderDate.toDateString() === today.toDateString();
  });

  const todayRevenue = todayOrders.reduce((sum, order) => sum + order.total, 0);

  return (
    <div>
      <h2 style={{ fontFamily: "'Playfair Display', serif", fontSize: 24, marginBottom: 24 }}>
        Dashboard Overview
      </h2>

      {/* Stats Cards */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))", gap: 20, marginBottom: 32 }}>
        <div style={{
          background: "var(--bg2)",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius)",
          padding: "20px",
          textAlign: "center"
        }}>
          <div style={{ fontSize: 32, marginBottom: 8 }}>📦</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: "var(--amber)" }}>{todayOrders.length}</div>
          <div style={{ color: "var(--text2)" }}>Today's Orders</div>
        </div>

        <div style={{
          background: "var(--bg2)",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius)",
          padding: "20px",
          textAlign: "center"
        }}>
          <div style={{ fontSize: 32, marginBottom: 8 }}>💰</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: "var(--green)" }}>{todayRevenue.toFixed(2)} EGP</div>
          <div style={{ color: "var(--text2)" }}>Today's Revenue</div>
        </div>

        <div style={{
          background: "var(--bg2)",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius)",
          padding: "20px",
          textAlign: "center"
        }}>
          <div style={{ fontSize: 32, marginBottom: 8 }}>🍽️</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: "var(--blue)" }}>{menuItems.length}</div>
          <div style={{ color: "var(--text2)" }}>Menu Items</div>
        </div>

        <div style={{
          background: "var(--bg2)",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius)",
          padding: "20px",
          textAlign: "center"
        }}>
          <div style={{ fontSize: 32, marginBottom: 8 }}>🎉</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: "var(--purple)" }}>{offers.length}</div>
          <div style={{ color: "var(--text2)" }}>Active Offers</div>
        </div>
      </div>

      {/* Recent Orders */}
      <div style={{
        background: "var(--bg2)",
        border: "1px solid var(--border)",
        borderRadius: "var(--radius)",
        padding: "20px"
      }}>
        <h3 style={{ fontFamily: "'Playfair Display', serif", fontSize: 20, marginBottom: 16 }}>
          Recent Orders
        </h3>
        {todayOrders.length === 0 ? (
          <p style={{ color: "var(--text2)", textAlign: "center", padding: "20px" }}>
            No orders today yet
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {todayOrders.slice(0, 5).map(order => (
              <div key={order.id} style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                padding: "12px",
                background: "var(--bg3)",
                borderRadius: "var(--radius)"
              }}>
                <div>
                  <div style={{ fontWeight: 600 }}>{order.id}</div>
                  <div style={{ fontSize: 12, color: "var(--text2)" }}>
                    {order.customerEmail} • {new Date(order.createdAt).toLocaleTimeString()}
                  </div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontWeight: 600, color: "var(--amber)" }}>{order.total.toFixed(2)} EGP</div>
                  <Badge color={getStatusColor(order.status)}>{order.status}</Badge>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// Menu Tab Component
function MenuTab({
  menuItems, showAddItemForm, setShowAddItemForm, editingItem, setEditingItem,
  itemForm, setItemForm, handleAddItem, handleEditItem, handleUpdateItem, handleDeleteItem
}) {
  const categories = [...new Set(menuItems.map(item => item.category))];

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }}>
        <h2 style={{ fontFamily: "'Playfair Display', serif", fontSize: 24 }}>
          Menu Management
        </h2>
        <Btn onClick={() => setShowAddItemForm(true)}>+ Add Menu Item</Btn>
      </div>

      {/* Add/Edit Form */}
      {(showAddItemForm || editingItem) && (
        <div style={{
          background: "var(--bg2)",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius)",
          padding: "20px",
          marginBottom: 24
        }}>
          <h3 style={{ marginBottom: 16 }}>
            {editingItem ? 'Edit Menu Item' : 'Add New Menu Item'}
          </h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 16, marginBottom: 16 }}>
            <Input
              label="Name"
              value={itemForm.name}
              onChange={(e) => setItemForm({...itemForm, name: e.target.value})}
              placeholder="Item name"
            />
            <Input
              label="Price (EGP)"
              type="number"
              value={itemForm.price}
              onChange={(e) => setItemForm({...itemForm, price: e.target.value})}
              placeholder="0.00"
            />
            <Input
              label="Category"
              value={itemForm.category}
              onChange={(e) => setItemForm({...itemForm, category: e.target.value})}
              placeholder="Mains, Drinks, etc."
            />
            <Input
              label="Emoji"
              value={itemForm.emoji}
              onChange={(e) => setItemForm({...itemForm, emoji: e.target.value})}
              placeholder="🍽️"
            />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 16, marginBottom: 16 }}>
            <Input
              label="Discount % (0 = none)"
              type="number"
              value={itemForm.discountPercent}
              onChange={(e) => setItemForm({...itemForm, discountPercent: e.target.value})}
              placeholder="0"
            />
            <div>
              <label style={{ fontSize: 13, color: "var(--text2)", display: "block", marginBottom: 6 }}>Item image</label>
              <input type="file" accept="image/png,image/jpeg,image/webp"
                onChange={(e) => handleUpload?.(e.target.files[0], (url) => setItemForm(f => ({ ...f, image: url })))} />
              {itemForm.image && <img src={resolveImage(itemForm.image)} alt="" style={{ width: 56, height: 56, objectFit: "cover", borderRadius: 8, marginTop: 8 }} />}
            </div>
          </div>
          {addonGroups.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <label style={{ fontSize: 13, color: "var(--text2)", display: "block", marginBottom: 6 }}>Add-on groups for this item</label>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {addonGroups.map(group => {
                  const active = (itemForm.addonGroupIds ?? []).includes(group.id);
                  return (
                    <button key={group.id} onClick={() => setItemForm({
                      ...itemForm,
                      addonGroupIds: active
                        ? itemForm.addonGroupIds.filter(id => id !== group.id)
                        : [...(itemForm.addonGroupIds ?? []), group.id],
                    })} style={{
                      padding: "6px 12px", borderRadius: 999, fontSize: 12, cursor: "pointer",
                      border: `1px solid ${active ? "var(--amber)" : "var(--border)"}`,
                      background: active ? "var(--amber-glow)" : "var(--bg3)",
                      color: active ? "var(--amber)" : "var(--text2)",
                    }}>{group.name}{group.isRequired ? " *" : ""}</button>
                  );
                })}
              </div>
            </div>
          )}
          <Input
            label="Description"
            value={itemForm.desc}
            onChange={(e) => setItemForm({...itemForm, desc: e.target.value})}
            placeholder="Item description"
          />
          <div style={{ display: "flex", gap: 12, marginTop: 16 }}>
            <Btn onClick={editingItem ? handleUpdateItem : handleAddItem}>
              {editingItem ? 'Update Item' : 'Add Item'}
            </Btn>
            <Btn
              variant="ghost"
              onClick={() => {
                setShowAddItemForm(false);
                setEditingItem(null);
                setItemForm({ name: '', price: '', category: '', desc: '', emoji: '🍽️', image: '', discountPercent: 0, addonGroupIds: [] });
              }}
            >
              Cancel
            </Btn>
          </div>
        </div>
      )}

      {/* Menu Items by Category */}
      {categories.map(category => (
        <div key={category} style={{ marginBottom: 32 }}>
          <h3 style={{ fontFamily: "'Playfair Display', serif", fontSize: 20, marginBottom: 16 }}>
            {category}
          </h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {menuItems.filter(item => item.category === category).map((item, i) => (
              <div key={item.id} style={{
                background: "var(--bg2)", border: "1px solid var(--border)", borderRadius: "var(--radius)",
                padding: "14px 20px", display: "flex", alignItems: "center", gap: 14,
                animation: `fadeUp 0.4s ${i * 0.05}s ease both`,
              }}>
                <span style={{ fontSize: 28 }}>{item.image ? (
                  <img
                    src={resolveImage(item.image)}
                    alt={item.name}
                    style={{ width: 50, height: 50, objectFit: "cover", borderRadius: 8 }}
                  />
                ) : (
                  <span>{item.emoji}</span>
                )}</span>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600 }}>{item.name}</div>
                  <div style={{ fontSize: 12, color: "var(--text3)" }}>{item.desc}</div>
                </div>
                <span style={{ color: "var(--amber)", fontWeight: 700 }}>{item.price} EGP</span>
                <div style={{ display: "flex", gap: 8 }}>
                  <Btn variant="ghost" size="sm" onClick={() => handleEditItem(item)}>Edit</Btn>
                  <Btn variant="danger" size="sm" onClick={() => handleDeleteItem(item.id)}>Delete</Btn>
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// Orders Tab Component
function OrdersTab({ filteredOrders, handleStatusChange }) {
  const nextStatuses = {
    placed: ['placed', 'confirmed', 'cancelled'],
    confirmed: ['confirmed', 'preparing', 'cancelled'],
    preparing: ['preparing', 'ready_for_pickup', 'cancelled'],
    ready_for_pickup: ['ready_for_pickup'],
    on_the_way: ['on_the_way'],
    delivered: ['delivered'],
    cancelled: ['cancelled'],
  };

  return (
    <div>
      <h2 style={{ fontFamily: "'Playfair Display', serif", fontSize: 24, marginBottom: 24 }}>
        Order Management
      </h2>

      {filteredOrders.length === 0 ? (
        <div style={{
          textAlign: "center",
          padding: "40px",
          background: "var(--bg2)",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius)"
        }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>📦</div>
          <p style={{ color: "var(--text2)" }}>No orders found</p>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {filteredOrders.map(order => (
            <div key={order.id} style={{
              background: "var(--bg2)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              padding: "20px"
            }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", marginBottom: 16 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 18 }}>{order.id}</h3>
                  <p style={{ color: "var(--text2)", margin: 4, fontSize: 14 }}>
                    {order.customerEmail} • {new Date(order.createdAt).toLocaleString()}
                  </p>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 18, fontWeight: 700, color: "var(--amber)", marginBottom: 8 }}>
                    {order.total.toFixed(2)} EGP
                  </div>
                  <select
                    value={order.status}
                    onChange={(e) => handleStatusChange(order.id, e.target.value)}
                    style={{
                      padding: "4px 8px",
                      border: "1px solid var(--border)",
                      borderRadius: "var(--radius)",
                      background: "var(--bg3)",
                      color: "var(--text)"
                    }}
                  >
                    {(nextStatuses[order.status] || [order.status]).map(status => (
                      <option key={status} value={status}>
                        {status.replaceAll('_', ' ').toUpperCase()}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {order.items.map((item, index) => (
                  <div key={index} style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    padding: "8px 12px",
                    background: "var(--bg3)",
                    borderRadius: "var(--radius)"
                  }}>
                    <span>{item.qty}x {item.name}</span>
                    <span style={{ fontWeight: 600 }}>{(item.price * item.qty).toFixed(2)} EGP</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Offers Tab Component
function OffersTab({
  offers, showAddOfferForm, setShowAddOfferForm, editingOffer, setEditingOffer,
  offerForm, setOfferForm, handleAddOffer, handleEditOffer, handleUpdateOffer, handleDeleteOffer
}) {
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }}>
        <h2 style={{ fontFamily: "'Playfair Display', serif", fontSize: 24 }}>
          Special Offers Management
        </h2>
        <Btn onClick={() => setShowAddOfferForm(true)}>+ Create Offer</Btn>
      </div>

      {/* Add/Edit Form */}
      {(showAddOfferForm || editingOffer) && (
        <div style={{
          background: "var(--bg2)",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius)",
          padding: "20px",
          marginBottom: 24
        }}>
          <h3 style={{ marginBottom: 16 }}>
            {editingOffer ? 'Edit Offer' : 'Create New Offer'}
          </h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 16, marginBottom: 16 }}>
            <Input
              label="Offer Name"
              value={offerForm.name}
              onChange={(e) => setOfferForm({...offerForm, name: e.target.value})}
              placeholder="e.g., Family Feast Deal"
            />
            <Input
              label="Original Price (EGP)"
              type="number"
              value={offerForm.originalPrice}
              onChange={(e) => setOfferForm({...offerForm, originalPrice: e.target.value})}
              placeholder="150.00"
            />
            <Input
              label="Discounted Price (EGP)"
              type="number"
              value={offerForm.discountedPrice}
              onChange={(e) => setOfferForm({...offerForm, discountedPrice: e.target.value})}
              placeholder="120.00"
            />
          </div>
          <Input
            label="Description"
            value={offerForm.description}
            onChange={(e) => setOfferForm({...offerForm, description: e.target.value})}
            placeholder="Describe the offer"
          />
          <Input
            label="Included Items (comma-separated)"
            value={offerForm.items}
            onChange={(e) => setOfferForm({...offerForm, items: e.target.value})}
            placeholder="Pizza, Drink, Dessert"
          />
          <div style={{ display: "flex", gap: 12, marginTop: 16 }}>
            <Btn onClick={editingOffer ? handleUpdateOffer : handleAddOffer}>
              {editingOffer ? 'Update Offer' : 'Create Offer'}
            </Btn>
            <Btn
              variant="ghost"
              onClick={() => {
                setShowAddOfferForm(false);
                setEditingOffer(null);
                setOfferForm({ name: '', description: '', originalPrice: '', discountedPrice: '', items: '' });
              }}
            >
              Cancel
            </Btn>
          </div>
        </div>
      )}

      {/* Offers List */}
      {offers.length === 0 ? (
        <div style={{
          textAlign: "center",
          padding: "40px",
          background: "var(--bg2)",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius)"
        }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>🎉</div>
          <p style={{ color: "var(--text2)" }}>No special offers created yet</p>
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 20 }}>
          {offers.map(offer => (
            <div key={offer.id} style={{
              background: "var(--bg2)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              padding: "20px"
            }}>
              <div style={{ marginBottom: 16 }}>
                <h3 style={{ margin: 0, fontSize: 18 }}>{offer.name}</h3>
                <p style={{ color: "var(--text2)", margin: 4, fontSize: 14 }}>{offer.description}</p>
              </div>

              <div style={{ marginBottom: 16 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                  <span style={{ textDecoration: "line-through", color: "var(--text3)" }}>
                    {offer.originalPrice} EGP
                  </span>
                  <span style={{ fontSize: 18, fontWeight: 700, color: "var(--green)" }}>
                    {offer.discountedPrice} EGP
                  </span>
                </div>
                <div style={{ fontSize: 12, color: "var(--green)" }}>
                  Save {(offer.originalPrice - offer.discountedPrice).toFixed(2)} EGP
                </div>
              </div>

              {offer.items && offer.items.length > 0 && (
                <div style={{ marginBottom: 16 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>Includes:</div>
                  <div style={{ fontSize: 12, color: "var(--text2)" }}>
                    {offer.items.join(', ')}
                  </div>
                </div>
              )}

              <div style={{ display: "flex", gap: 8 }}>
                <Btn variant="ghost" size="sm" onClick={() => handleEditOffer(offer)}>Edit</Btn>
                <Btn variant="danger" size="sm" onClick={() => handleDeleteOffer(offer.id)}>Delete</Btn>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Reports Tab Component
function ReportsTab({ report, reportMonth, setReportMonth, reportYear, setReportYear, generateReport, insights }) {
  const months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  return (
    <div>
      <h2 style={{ fontFamily: "'Playfair Display', serif", fontSize: 24, marginBottom: 24 }}>
        Monthly Reports
      </h2>

      {insights && (
        <div style={{ background: "var(--bg2)", border: "1px solid var(--border)", borderRadius: "var(--radius)", padding: 20, marginBottom: 24 }}>
          <h3 style={{ marginBottom: 12 }}>Last {insights.summary.days} days</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12, marginBottom: 16 }}>
            {[
              ['Revenue', `${insights.summary.revenue} EGP`],
              ['Orders', insights.summary.totalOrders],
              ['Delivered', insights.summary.deliveredOrders],
              ['Cancelled', `${insights.summary.cancelledOrders} (${insights.summary.cancellationRate}%)`],
              ['Avg order', `${insights.summary.averageOrder} EGP`],
              ['Customers', insights.summary.uniqueCustomers],
              ['Delivery cost borne', `${insights.summary.platformDeliveryCost} EGP`],
              ['Peak hour', insights.summary.peakHour !== null ? `${insights.summary.peakHour}:00` : '—'],
            ].map(([label, value]) => (
              <div key={label} style={{ background: "var(--bg3)", borderRadius: 10, padding: "12px 14px" }}>
                <div style={{ fontSize: 18, fontWeight: 700, color: "var(--amber)" }}>{value}</div>
                <div style={{ fontSize: 12, color: "var(--text2)" }}>{label}</div>
              </div>
            ))}
          </div>
          {insights.summary.topItems.length > 0 && (
            <p style={{ fontSize: 13, color: "var(--text2)", marginBottom: 16 }}>
              Top items: {insights.summary.topItems.map(t => `${t.name} ×${t.quantity}`).join(' · ')}
            </p>
          )}
          <h4 style={{ marginBottom: 10 }}>💡 Suggestions from your sales data</h4>
          {insights.suggestions.map((sug, i) => (
            <div key={i} style={{ padding: "10px 0", borderBottom: "1px solid var(--border)" }}>
              <strong>{sug.title}</strong>
              <div style={{ fontSize: 13, color: "var(--text2)" }}>{sug.detail}</div>
              <div style={{ fontSize: 12, color: "var(--text3)" }}>Evidence: {sug.evidence}</div>
            </div>
          ))}
        </div>
      )}

      {/* Report Controls */}
      <div style={{
        background: "var(--bg2)",
        border: "1px solid var(--border)",
        borderRadius: "var(--radius)",
        padding: "20px",
        marginBottom: 24
      }}>
        <div style={{ display: "flex", gap: 16, alignItems: "end", marginBottom: 16 }}>
          <div>
            <label style={{ fontSize: 14, color: "var(--text2)", marginBottom: 8, display: "block" }}>
              Month
            </label>
            <select
              value={reportMonth}
              onChange={(e) => setReportMonth(parseInt(e.target.value))}
              style={{
                padding: "8px 12px",
                border: "1px solid var(--border)",
                borderRadius: "var(--radius)",
                background: "var(--bg3)",
                color: "var(--text)"
              }}
            >
              {months.map((month, index) => (
                <option key={index + 1} value={index + 1}>{month}</option>
              ))}
            </select>
          </div>

          <div>
            <label style={{ fontSize: 14, color: "var(--text2)", marginBottom: 8, display: "block" }}>
              Year
            </label>
            <select
              value={reportYear}
              onChange={(e) => setReportYear(parseInt(e.target.value))}
              style={{
                padding: "8px 12px",
                border: "1px solid var(--border)",
                borderRadius: "var(--radius)",
                background: "var(--bg3)",
                color: "var(--text)"
              }}
            >
              {[2024, 2025, 2026, 2027].map(year => (
                <option key={year} value={year}>{year}</option>
              ))}
            </select>
          </div>

          <Btn onClick={generateReport}>Generate Report</Btn>
        </div>
      </div>

      {/* Report Display */}
      {report ? (
        <div>
          <h3 style={{ fontFamily: "'Playfair Display', serif", fontSize: 20, marginBottom: 16 }}>
            Report for {months[report.period.split('-')[1] - 1]} {report.period.split('-')[0]}
          </h3>

          {/* Summary Stats */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 20, marginBottom: 24 }}>
            <div style={{
              background: "var(--bg2)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              padding: "20px",
              textAlign: "center"
            }}>
              <div style={{ fontSize: 24, fontWeight: 700, color: "var(--amber)" }}>{report.totalOrders}</div>
              <div style={{ color: "var(--text2)" }}>Total Orders</div>
            </div>

            <div style={{
              background: "var(--bg2)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              padding: "20px",
              textAlign: "center"
            }}>
              <div style={{ fontSize: 24, fontWeight: 700, color: "var(--green)" }}>{report.totalRevenue.toFixed(2)} EGP</div>
              <div style={{ color: "var(--text2)" }}>Total Revenue</div>
            </div>

            <div style={{
              background: "var(--bg2)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius)",
              padding: "20px",
              textAlign: "center"
            }}>
              <div style={{ fontSize: 24, fontWeight: 700, color: "var(--blue)" }}>{report.averageOrderValue.toFixed(2)} EGP</div>
              <div style={{ color: "var(--text2)" }}>Average Order Value</div>
            </div>
          </div>

          {/* Category Breakdown */}
          <div style={{
            background: "var(--bg2)",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius)",
            padding: "20px"
          }}>
            <h4 style={{ marginBottom: 16 }}>Sales by Category</h4>
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {Object.entries(report.categoryStats).map(([category, stats]) => (
                <div key={category} style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "12px",
                  background: "var(--bg3)",
                  borderRadius: "var(--radius)"
                }}>
                  <span style={{ fontWeight: 600 }}>{category}</span>
                  <div style={{ textAlign: "right" }}>
                    <div>{stats.count} items sold</div>
                    <div style={{ color: "var(--amber)", fontWeight: 600 }}>{stats.revenue.toFixed(2)} EGP</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div style={{
          textAlign: "center",
          padding: "40px",
          background: "var(--bg2)",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius)"
        }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>📈</div>
          <p style={{ color: "var(--text2)" }}>Select a month and year to generate a report</p>
        </div>
      )}
    </div>
  );
}

function getStatusColor(status) {
  const colors = {
    placed: 'var(--blue)',
    confirmed: 'var(--amber)',
    preparing: 'var(--orange)',
    ready_for_pickup: '#e67e22',
    on_the_way: 'var(--purple)',
    delivered: 'var(--green)',
    cancelled: 'var(--red)'
  };
  return colors[status] || 'var(--text3)';
}

function AccessDenied() {
  const { setPage } = useApp();
  const navigate = useNavigate();
  return (
    <div style={{ maxWidth: 500, margin: "80px auto", padding: 24, textAlign: "center" }}>
      <div style={{ fontSize: 64, marginBottom: 20 }}>🚫</div>
      <h2 style={{ fontFamily: "'Playfair Display', serif", fontSize: 28, marginBottom: 12 }}>Access Denied</h2>
      <p style={{ color: "var(--text2)", marginBottom: 28 }}>You don't have permission to view this page.</p>
      <Btn onClick={() => navigate("/")}>Go Home</Btn>
    </div>
  );
}

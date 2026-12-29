import { useEffect, useState } from 'react';
import ItemsAvailable from '../components/items-available';
import type { Item } from '../components/items-available';
import SideActions from '../components/side-actions';
import SideCart from '../components/side-cart';
import styles from './styling/store.module.css';
import { Grid } from '~/components/grid';
import LockScreen from './lock';

function Store() {
	const [CartItems, setCartItems] = useState<Item[]>([]);
	const [sampleItems, setSampleItems] = useState<Item[]>([]);
	const [showPayScreen, setShowPayScreen] = useState(false);

	const getAuthHeaders = (): Record<string, string> => {
		const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
		return token ? { Authorization: `Bearer ${token}` } : {};
	};

	useEffect(() => {
		let cancelled = false;

		fetch('http://localhost:3000/items', {
			headers: getAuthHeaders(),
		})
			.then(response => (response.ok ? response.json() : []))
			.then(items => {
				if (!cancelled && Array.isArray(items)) {
					setSampleItems(items as Item[]);
				}
			})
			.catch(error => {
				console.error('Failed to fetch items:', error);
			});

		return () => {
			cancelled = true;
		};
	}, []);

	function addToCart(item: Item) {
		console.log(`Added to cart: ${item.name}`);
		const addedQuantity = item.quantity ?? 1;
		setCartItems(previousItems => {
			if (previousItems.find(i => i.id === item.id)) {
				// If item already in cart, increase quantity
				return previousItems.map(i =>
					i.id === item.id ? {...i, quantity: (i.quantity ?? 0) + addedQuantity} : i);
			}

			// Else add new item to cart
			return [...previousItems, {...item, quantity: addedQuantity}];
		});
	}

	function updateQuantity(id: Item['id'], delta: number) {
		setCartItems(previousItems => previousItems.map(item => {
			if (item.id === id) {
				const newQuantity = (item.quantity ?? 0) + delta;
				if (newQuantity <= 0) {
					return null;
				} // Logic to handle removal if routed here, or just prevent < 1

				return {...item, quantity: newQuantity} as Item;
			}

			return item;
		}).filter((item): item is Item => item !== null));
	}

	function removeItem(id: Item['id']) {
		setCartItems(previousItems => previousItems.filter(item => item.id !== id));
	}




	function PayScreen() {

		return (
			<div className={styles.payScreen} id='pay-screen'>
				<h2>Payment Screen</h2>
				<p>Implement payment processing here.</p>
				<button onClick={() => {
					console.log('Payment processed');
				}}>Process Payment</button>
			</div>
		);
	}

	async function handlePayNow() {
		setShowPayScreen(true);
		const intent = await fetch('http://localhost:3000/tx/new', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				...getAuthHeaders(),
			},
			body: JSON.stringify({
				amount: 1000,
				currency: 'usd',
				payment_method_types: ['card_present'],
				capture_method: 'automatic',
				payment_method_options: {
				card_present: {
					capture_method: 'manual_preferred'
				}
				}
			}),
			});
			const intentData = await intent.json();
			console.log('Payment Intent created:', intentData);

			await fetch('http://localhost:3000/tx/simulate', {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					...getAuthHeaders(),
				},
				body: JSON.stringify({
					payment_intent_id: intentData.data,
					card_number: '4242424242424242', // Replace with actual card number
					reader_id: intentData.reader_id, // Replace with actual reader ID
				}),
			});

			const processResponse = await fetch('http://localhost:3000/tx/process', {
				method: 'POST',
				headers: {
				'Content-Type': 'application/json',
				...getAuthHeaders(),
				},
				body: JSON.stringify({
				payment_intent_id: intentData.data,
				reader_id: intentData.reader_id, // Replace with actual reader ID
				}),
			});

			const processData = await processResponse.json();

		
			console.log('Reader payment completed:', processData);

			setTimeout(() => {
				setShowPayScreen(false);
				setCartItems([]);
			}, 3000);
		
	}
		

	return (
		<div id='top-container'>
			<LockScreen />
			<Grid >
				<SideCart items={CartItems} updateQuantity={updateQuantity} removeItem={removeItem} />
				<SideActions handlePayNow={handlePayNow} />
				{showPayScreen ? (
					<PayScreen />
				) : (
					<ItemsAvailable items={sampleItems} addToCart={addToCart} />
				)}
			</Grid>
		</div>
	);
}

export { Store };
